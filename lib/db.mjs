import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMBEDDED_MIGRATIONS } from './schema-sql.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Netlify consumes `netlify/database/` at deploy time and does NOT ship it into
 * the server runtime, so reading it there fails with ENOENT once deployed. That
 * silently broke startup migrations for any external Postgres. The build copies
 * the same files into `lib/migrations/`, which is part of the server bundle, and
 * we fall back to that copy.
 */
const REPO_MIGRATIONS = path.join(here, '..', 'netlify', 'database', 'migrations');
const BUNDLED_MIGRATIONS = path.join(here, 'migrations');
export const MIGRATIONS_DIR = fs.existsSync(REPO_MIGRATIONS) ? REPO_MIGRATIONS : BUNDLED_MIGRATIONS;

/**
 * Resolve the Postgres connection string.
 *  - QUASAR_DB_URL: an explicit override that wins over everything. This is how
 *    a second Netlify project is pointed at an EXISTING database instead of the
 *    empty one Netlify auto-provisions for it. Without it, moving a site to a
 *    new project silently starts with no accounts and no chat history.
 *  - on Netlify: NETLIFY_DB_URL is injected, or @netlify/database resolves it
 *  - locally:    DATABASE_URL (see scripts/dev.mjs)
 *
 * DATABASE_URL is deliberately NOT promoted above NETLIFY_DB_URL: a site can
 * hold both (an old external string left over alongside the provisioned one),
 * and reordering them would switch a live site onto the wrong database.
 */
async function resolveConnectionString() {
  // NETLIFY_DATABASE_URL is the older name; accept it so a project provisioned
  // under the beta still connects.
  const explicit = process.env.QUASAR_DB_URL
    || process.env.NETLIFY_DB_URL
    || process.env.NETLIFY_DATABASE_URL
    || process.env.DATABASE_URL;
  if (explicit) return explicit;
  try {
    const mod = await import('@netlify/database');
    if (typeof mod.getConnectionString === 'function') {
      // May be sync or async depending on the package version.
      const resolved = await mod.getConnectionString();
      if (resolved) return resolved;
    }
  } catch { /* not on Netlify, or no database provisioned */ }
  throw new Error(
    'No database connection. Set DATABASE_URL (local) or enable Netlify Database (deployed).'
  );
}

/** Never let a credential reach a response body or a log line. */
const redact = s => String(s || '')
  .replace(/postgres(?:ql)?:\/\/[^\s"']*/gi, 'postgres://[redacted]')
  .replace(/password=[^\s;"']*/gi, 'password=[redacted]');

/**
 * Public, credential-free diagnostics for /api/health. A green deploy can still
 * be an app that cannot reach its database, so this reports the real state.
 */
export async function dbHealth() {
  const sources = {
    QUASAR_DB_URL: !!process.env.QUASAR_DB_URL,
    NETLIFY_DB_URL: !!process.env.NETLIFY_DB_URL,
    NETLIFY_DATABASE_URL: !!process.env.NETLIFY_DATABASE_URL,
    DATABASE_URL: !!process.env.DATABASE_URL,
  };
  let driverPackage = false;
  try {
    const mod = await import('@netlify/database');
    driverPackage = typeof mod.getConnectionString === 'function';
  } catch { /* not installed */ }

  const base = { onNetlify: !!process.env.NETLIFY, driverPackage, sources };
  try {
    await resolveConnectionString();
  } catch (err) {
    return {
      ...base, db: 'not-configured', reason: redact(err.message),
      hint: 'In Netlify: Data & Storage > Database. If a database is listed, redeploy with a full build so the connection is injected. If none is listed, create one.',
    };
  }
  try {
    const row = await one('SELECT count(*)::int AS users FROM users WHERE deleted_at IS NULL');
    const col = await one(
      `SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='is_owner'`);
    return {
      ...base, db: 'connected', users: row ? row.users : 0,
      schema: col ? 'up-to-date' : 'migrations-pending',
    };
  } catch (err) {
    const attempt = lastSchemaAttempt;
    return {
      ...base, db: 'unreachable', reason: redact(err.message),
      ...(attempt && !attempt.ok ? { migrationError: attempt.reason } : {}),
    };
  }
}

let pool = null;
let poolPromise = null;

export async function getPool() {
  if (pool) return pool;
  if (!poolPromise) {
    poolPromise = (async () => {
      const connectionString = await resolveConnectionString();
      // Created once and reused: on Netlify Server the process is long-lived,
      // so every request shares this pool instead of opening new connections.
      pool = new pg.Pool({
        connectionString,
        max: Number(process.env.PG_POOL_MAX || 8),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
        ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
      });
      pool.on('error', err => console.error('[quasar] idle pg client error:', err.message));
      return pool;
    })();
  }
  return poolPromise;
}

export async function query(text, params = []) {
  const p = await getPool();
  return p.query(text, params);
}

export async function one(text, params = []) {
  const { rows } = await query(text, params);
  return rows[0] || null;
}

export async function many(text, params = []) {
  const { rows } = await query(text, params);
  return rows;
}

/** Run `fn(client)` inside a transaction, rolling back on any throw. */
export async function tx(fn) {
  const p = await getPool();
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The migrations to run, in order.
 *
 * Read from disk when the files are there (local dev, `npm run migrate`).
 * Netlify flattens the server into one directory and only ships what the
 * bundler can trace through imports, so .sql files are absent at runtime —
 * both the repo folder and a copied one. In that case fall back to the SQL
 * embedded in lib/schema-sql.mjs, which is a normal import and always ships.
 */
function migrationList(dir) {
  try {
    const out = [];
    for (const entry of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, entry);
      const file = fs.statSync(full).isDirectory() ? path.join(full, 'migration.sql') : full;
      if (!file.endsWith('.sql')) continue;
      out.push({ name: entry.replace(/\.sql$/, ''), sql: fs.readFileSync(file, 'utf8') });
    }
    if (out.length) return out;
  } catch { /* not shipped — use the embedded copy */ }
  return EMBEDDED_MIGRATIONS;
}

/**
 * Apply migrations. Netlify does this for its own managed database at deploy
 * time; an external Postgres has no such lifecycle, so it happens here too.
 */
export async function migrate(dir = MIGRATIONS_DIR, runner = null) {
  // `runner` lets ensureSchema run everything inside one transaction, which is
  // required for pooled connections (PgBouncer transaction mode).
  const run = runner ? (t, p) => runner.query(t, p) : (t, p) => query(t, p);
  await run(`CREATE TABLE IF NOT EXISTS quasar_local_migrations (
    name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`, []);
  let applied = 0;
  for (const { name, sql } of migrationList(dir)) {
    const seen = (await run('SELECT 1 FROM quasar_local_migrations WHERE name = $1', [name])).rows[0];
    if (seen) continue;
    if (runner) {
      await run(sql, []);
      await run('INSERT INTO quasar_local_migrations (name) VALUES ($1)', [name]);
    } else {
      await tx(async client => {
        await client.query(sql);
        await client.query('INSERT INTO quasar_local_migrations (name) VALUES ($1)', [name]);
      });
    }
    applied++;
    console.log(`[quasar] applied migration ${name}`);
  }
  if (!applied) console.log('[quasar] database schema already up to date');
  return applied;
}

const SCHEMA_LOCK = 72139001;

/**
 * Apply migrations at startup, safely.
 *
 * Netlify applies migrations for its own managed database, but an external
 * Postgres (Neon, Supabase, …) connected through DATABASE_URL gets no such
 * lifecycle. Running them here makes either path work. Every statement is
 * idempotent and an advisory lock serialises concurrent instances.
 *
 * Never throws: a missing database must not stop the server from booting, or
 * /api/health could not report the problem.
 */
/* Last attempt, so /api/health can explain WHY the schema is missing instead
 * of only reporting that a table does not exist. Never contains credentials. */
let lastSchemaAttempt = null;
export const schemaAttempt = () => lastSchemaAttempt;

/**
 * Apply migrations. The timeout is generous on purpose: an external Postgres
 * (Neon, Supabase) suspends when idle, and waking it can take several seconds
 * before the first statement even runs. A short timeout rolled the whole
 * migration transaction back on every boot, so the tables were never created
 * and the site reported `relation "users" does not exist` for ever.
 */
export async function ensureSchema({ timeoutMs = 60_000 } = {}) {
  let client = null;
  try {
    const p = await getPool();
    client = await p.connect();
    // A TRANSACTION-level advisory lock, held on the same connection that runs
    // the migrations. Session-level locks are not supported by PgBouncer
    // transaction pooling (Neon/Supabase pooled endpoints).
    const work = (async () => {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [SCHEMA_LOCK]);
      const n = await migrate(MIGRATIONS_DIR, client);
      await client.query('COMMIT');
      return n;
    })();
    // The timer must be cleared once the work settles, otherwise it keeps the
    // Node event loop alive for the full timeout after a fast success.
    let timer = null;
    const applied = await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('schema check timed out')), timeoutMs);
      }),
    ]).finally(() => { if (timer) clearTimeout(timer); });
    lastSchemaAttempt = { ok: true, applied, at: Date.now() };
    return { ok: true, applied };
  } catch (err) {
    if (client) { try { await client.query('ROLLBACK'); } catch { /* nothing open */ } }
    lastSchemaAttempt = { ok: false, reason: redact(err.message), at: Date.now() };
    return { ok: false, reason: redact(err.message) };
  } finally {
    if (client) { try { client.release(); } catch { /* already released */ } }
  }
}

export async function closePool() {
  if (pool) { const p = pool; pool = null; poolPromise = null; await p.end(); }
}
