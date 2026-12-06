import crypto from 'node:crypto';
import { query, many } from './db.mjs';
import { json, fail, body } from './core.mjs';

let serviceAccountCache = null;
let oauthCache = { token: '', expiresAt: 0 };

function decodeSecret(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (raw.startsWith('{')) return raw;
  try {
    return Buffer.from(raw, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

function serviceAccount() {
  if (serviceAccountCache) return serviceAccountCache;
  const raw = decodeSecret(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
    || decodeSecret(process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64);
  if (!raw) return null;
  try {
    const account = JSON.parse(raw);
    if (!account.project_id || !account.client_email || !account.private_key) return null;
    serviceAccountCache = account;
    return account;
  } catch {
    return null;
  }
}

export function fcmConfigured() {
  return !!serviceAccount();
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

async function accessToken() {
  const account = serviceAccount();
  if (!account) return null;
  const now = Math.floor(Date.now() / 1000);
  if (oauthCache.token && oauthCache.expiresAt > now + 60) return oauthCache.token;

  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claims}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), {
    key: account.private_key,
    padding: crypto.constants.RSA_PKCS1_PADDING,
  });
  const assertion = `${unsigned}.${base64url(signature)}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Firebase OAuth failed (${res.status})`);
  }
  oauthCache = {
    token: data.access_token,
    expiresAt: now + Number(data.expires_in || 3600),
  };
  return oauthCache.token;
}

function stringData(payload) {
  const out = {};
  for (const [key, value] of Object.entries(payload || {})) {
    if (value !== null && value !== undefined) out[key] = String(value);
  }
  return out;
}

async function sendOne(row, data, collapseKey) {
  const account = serviceAccount();
  const token = await accessToken();
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      message: {
        token: row.token,
        data: stringData(data),
        android: {
          priority: 'high',
          ttl: '43200s',
          ...(collapseKey ? { collapse_key: collapseKey } : {}),
        },
      },
    }),
  });
  if (res.ok) {
    query('UPDATE push_fcm_tokens SET last_used = now() WHERE id = $1', [row.id]).catch(() => {});
    return true;
  }
  const detail = await res.text().catch(() => '');
  if (res.status === 404 || res.status === 410 || /UNREGISTERED|INVALID/.test(detail)) {
    query('DELETE FROM push_fcm_tokens WHERE id = $1', [row.id]).catch(() => {});
  } else {
    console.warn('[quasar] FCM push failed:', res.status, detail.slice(0, 300));
  }
  return false;
}

export async function sendToUsers(userIds, dataFactory, { collapseKey = '' } = {}) {
  if (!userIds?.length || !fcmConfigured()) return 0;
  const rows = await many(
    'SELECT * FROM push_fcm_tokens WHERE user_id = ANY($1::bigint[])',
    [userIds.map(String)]);
  if (!rows.length) return 0;
  const results = await Promise.all(rows.map(async row => {
    try {
      const data = await dataFactory(String(row.user_id), row);
      return await sendOne(row, data, collapseKey);
    } catch (err) {
      console.warn('[quasar] FCM payload failed:', err?.message || err);
      return false;
    }
  }));
  return results.filter(Boolean).length;
}

function cleanToken(value) {
  const token = String(value || '').trim();
  if (token.length < 50 || token.length > 4096 || /\s/.test(token)) return null;
  return token;
}

export async function subscribe(req, user) {
  const b = await body(req);
  const token = cleanToken(b.token);
  if (!token) return fail('That is not a valid Firebase device token.');
  const platform = String(b.platform || 'android').slice(0, 30);
  await query(
    `INSERT INTO push_fcm_tokens (user_id, token, platform, user_agent)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (token) DO UPDATE
       SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform,
           user_agent = EXCLUDED.user_agent, last_used = now()`,
    [user.id, token, platform, String(req.headers.get('user-agent') || '').slice(0, 300)]);
  await query(
    `DELETE FROM push_fcm_tokens WHERE user_id = $1 AND id NOT IN (
       SELECT id FROM push_fcm_tokens WHERE user_id = $1 ORDER BY last_used DESC LIMIT 6)`,
    [user.id]);
  return json({ ok: true, mode: 'android' }, 201);
}

export async function unsubscribe(req, user) {
  const b = await body(req);
  const token = cleanToken(b.token);
  if (token) await query('DELETE FROM push_fcm_tokens WHERE token = $1 AND user_id = $2', [token, user.id]);
  else await query('DELETE FROM push_fcm_tokens WHERE user_id = $1', [user.id]);
  return json({ ok: true });
}

export async function listDevices(req, user) {
  const rows = await many(
    `SELECT id, platform, user_agent, created_at, last_used
       FROM push_fcm_tokens WHERE user_id = $1 ORDER BY last_used DESC`,
    [user.id]);
  return json({
    devices: rows.map(row => ({
      id: String(row.id),
      platform: row.platform,
      userAgent: row.user_agent,
      createdAt: new Date(row.created_at).getTime(),
      lastUsed: new Date(row.last_used).getTime(),
    })),
  });
}
