import crypto from 'node:crypto';
import { one, query } from './db.mjs';

/* ── Passwords ────────────────────────────────────────────────────────────
 * scrypt (built into Node, no native dependency to bundle). Parameters are
 * stored alongside the hash so they can be raised later without breaking
 * existing passwords.
 * --------------------------------------------------------------------- */

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function scrypt(password, salt, opts) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, opts.keylen, { N: opts.N, r: opts.r, p: opts.p, maxmem: 64 * 1024 * 1024 },
      (err, key) => err ? reject(err) : resolve(key));
  });
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, keyB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const opts = { N: Number(N), r: Number(r), p: Number(p), keylen: Buffer.from(keyB64, 'base64').length };
    const expected = Buffer.from(keyB64, 'base64');
    const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), opts);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/* ── Sessions ─────────────────────────────────────────────────────────────
 * The browser holds a random token; the database holds only its SHA-256, so a
 * database leak does not hand over usable sessions.
 * --------------------------------------------------------------------- */

// A year by default, and the expiry slides forward on use, so people stay
// signed in on their phone and push notifications keep arriving.
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 365);
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

export async function createSession(userId, userAgent = '', ip = '') {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await query('INSERT INTO sessions (token_hash, user_id, expires_at, user_agent, ip) VALUES ($1, $2, $3, $4, $5)',
    [sha256(token), userId, expires, String(userAgent).slice(0, 300), String(ip).slice(0, 64)]);
  return { token, expiresAt: expires.toISOString() };
}

export async function userFromToken(token) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const user = await one(
    `SELECT u.*, s.token_hash
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.deleted_at IS NULL`,
    [sha256(token)]
  );
  if (user) {
    // Throttled so a busy client does not write on every single request.
    // The expiry slides forward too: keep using QUASAR and you stay signed in,
    // which is what makes notifications keep working on a phone.
    query(`UPDATE sessions SET last_used = now(),
              expires_at = GREATEST(expires_at, now() + ($2 || ' days')::interval)
            WHERE token_hash = $1 AND last_used < now() - interval '60 seconds'`,
      [user.token_hash, String(SESSION_DAYS)])
      .catch(() => {});
  }
  return user;
}

export async function listSessions(userId, currentToken) {
  const { rows } = await import('./db.mjs').then(m => m.query(
    `SELECT token_hash, user_agent, created_at, last_used, expires_at
       FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY last_used DESC`,
    [userId]
  ));
  const currentHash = sha256(currentToken || '');
  return rows.map(r => ({
    id: r.token_hash.slice(0, 16),
    current: r.token_hash === currentHash,
    userAgent: r.user_agent,
    createdAt: new Date(r.created_at).getTime(),
    lastUsed: new Date(r.last_used).getTime(),
    expiresAt: new Date(r.expires_at).getTime(),
  }));
}

export async function revokeSession(userId, sessionId, keepToken) {
  const currentHash = sha256(keepToken || '');
  await query(
    `DELETE FROM sessions
      WHERE user_id = $1 AND left(token_hash, 16) = $2 AND token_hash <> $3`,
    [userId, String(sessionId).slice(0, 16), currentHash]
  );
}

export async function destroySession(token) {
  if (!token) return;
  await query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}

export async function destroyOtherSessions(userId, keepToken) {
  await query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, sha256(keepToken || '')]);
}

export async function pruneSessions() {
  await query('DELETE FROM sessions WHERE expires_at < now()');
}

/* ── Brute-force throttle ─────────────────────────────────────────────────
 * Persisted in Postgres rather than memory, so it still holds when the
 * backend runs as several instances or as serverless functions.
 * --------------------------------------------------------------------- */

const WINDOW_MS = 10 * 60_000;
const MAX_ATTEMPTS = 12;

export async function checkThrottle(key) {
  const row = await one('SELECT n, at FROM login_attempts WHERE key = $1', [key]);
  if (!row) return { blocked: false, remaining: MAX_ATTEMPTS };
  const age = Date.now() - new Date(row.at).getTime();
  if (age > WINDOW_MS) return { blocked: false, remaining: MAX_ATTEMPTS };
  return { blocked: row.n >= MAX_ATTEMPTS, remaining: Math.max(0, MAX_ATTEMPTS - row.n),
           retryIn: Math.ceil((WINDOW_MS - age) / 1000) };
}

export async function recordFailure(key) {
  await query(
    `INSERT INTO login_attempts (key, n, at) VALUES ($1, 1, now())
     ON CONFLICT (key) DO UPDATE
       SET n = CASE WHEN login_attempts.at < now() - interval '10 minutes' THEN 1 ELSE login_attempts.n + 1 END,
           at = now()`,
    [key]
  );
}

export async function clearFailures(key) {
  await query('DELETE FROM login_attempts WHERE key = $1', [key]);
}
