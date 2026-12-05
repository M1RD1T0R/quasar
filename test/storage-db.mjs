/**
 * Files inside Postgres — the mode that makes QUASAR portable to a free host
 * with no object store and no persistent disk.
 *
 *   npm run test:storage
 *
 * Boots its own server with QUASAR_STORAGE=database on :3105, uploads real
 * bytes, reads them back, restarts the server and proves the files survived.
 */
import { spawn } from 'node:child_process';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const PORT = Number(process.env.STORAGE_TEST_PORT || 3105);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = process.env.QUASAR_TEST_DB_URL || 'postgres://quasar:quasar@127.0.0.1:5432/quasar_test';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const client = new pg.Client({ connectionString: DB });
await client.connect();
await client.query('TRUNCATE users, rooms, login_attempts RESTART IDENTITY CASCADE');
await client.end();

let child = null;
let log = '';
async function boot() {
  child = spawn(process.execPath, ['scripts/serve.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      QUASAR_DB_URL: DB,
      QUASAR_STORAGE: 'database',
      PORT: String(PORT),
      // A disk folder that must NOT be used, to prove where the bytes live.
      QUASAR_UPLOAD_DIR: path.join(ROOT, 'data', 'should-stay-empty'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return true; } catch { /* starting */ }
    await sleep(250);
  }
  return false;
}
async function stop() {
  if (!child) return;
  child.kill('SIGTERM');
  await sleep(900);
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
  child = null;
}

async function api(p, { method = 'GET', token, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers: h, body: payload });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, type: ct };
}

// A real, valid PNG (4×4) so the image path is exercised too.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFUlEQVR42mP8//8/AwMDAwMjiAcASbUD/UFRuMsAAAAASUVORK5CYII=', 'base64');

console.log('\n── booting with files in Postgres ──');
ok('the server starts', await boot(), log.slice(-300));
const health = await api('/api/health');
ok('health says database storage', health.data.storage?.backend === 'database', JSON.stringify(health.data.storage));
ok('and calls it durable', health.data.storage?.durable === true);
ok('the write/read/delete probe passes', health.data.storage?.roundTrip === true, JSON.stringify(health.data.storage));
ok('the connection string is the one we set', health.data.sources?.QUASAR_DB_URL === true);

const suffix = Math.random().toString(36).slice(2, 8);
const me = await api('/api/auth/signup', { method: 'POST', body: { username: 'store' + suffix, password: 'testpass123', displayName: 'Store Tester' } });
ok('an account can be made', me.status === 201, JSON.stringify(me.data).slice(0, 120));
const token = me.data.token;

console.log('\n── a picture goes into the database ──');
const up = await api('/api/upload', {
  method: 'POST', token, raw: PNG,
  headers: { 'Content-Type': 'image/png', 'X-Filename': 'tiny.png' },
});
ok('upload accepted', up.status === 201, JSON.stringify(up.data).slice(0, 120));
const key = up.data.key;
const served = await api('/api/files/' + key, { token });
ok('it comes back', served.status === 200, String(served.status));
ok('as the right type', served.type.includes('image/png'), served.type);
ok('byte for byte identical', Buffer.isBuffer(served.data) && served.data.equals(PNG), `${served.data?.length} vs ${PNG.length}`);

const row = new pg.Client({ connectionString: DB });
await row.connect();
const found = await row.query('SELECT size, mime FROM upload_blobs WHERE key=$1', [key]);
ok('the bytes really are in Postgres', found.rows.length === 1, JSON.stringify(found.rows));
ok('with the right size', Number(found.rows[0]?.size) === PNG.length);
await row.end();

const prof = await api('/api/me/profile', { method: 'POST', token, body: { avatarKey: key } });
ok('it can be set as an avatar', prof.status === 200 && !!prof.data.user?.avatar);

console.log('\n── limits that fit a free database ──');
const limits = await api('/api/upload/limits', { token });
ok('the per-file ceiling is lowered', limits.data.maxBytes <= 10 * 1024 * 1024, JSON.stringify(limits.data));
ok('the quota is lowered too', limits.data.quotaMb <= 60, JSON.stringify(limits.data));
const tooBig = await api('/api/upload', {
  method: 'POST', token, raw: Buffer.alloc(11 * 1024 * 1024, 7),
  headers: { 'Content-Type': 'image/png', 'X-Filename': 'huge.png' },
});
ok('an 11 MB file is refused', tooBig.status === 413, String(tooBig.status));

console.log('\n── chunked uploads still work ──');
const big = Buffer.alloc(2 * 1024 * 1024, 3);
const start = await api('/api/upload/start', { method: 'POST', token, body: { filename: 'big.bin', mime: 'application/zip', size: big.length } });
ok('a chunked upload can start', start.status === 200 || start.status === 201, JSON.stringify(start.data).slice(0, 140));
if (start.data?.uploadId) {
  const id = start.data.uploadId;
  const part = start.data.partSize || 4 * 1024 * 1024;
  let allParts = true;
  let i = 0;
  for (let off = 0; off < big.length; off += part) {
    const slice = big.subarray(off, off + part);
    const r = await api(`/api/upload/part?id=${id}&index=${i}`, {
      method: 'POST', token, raw: slice,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    if (r.status >= 300) { allParts = false; ok('part ' + i + ' accepted', false, JSON.stringify(r.data).slice(0, 120)); break; }
    i++;
  }
  ok('every part stored in Postgres', allParts && i === start.data.parts, `${i} of ${start.data.parts}`);
  const fin = await api('/api/upload/finish', { method: 'POST', token, body: { uploadId: id } });
  ok('and the file is joined', fin.status === 201, JSON.stringify(fin.data).slice(0, 140));
  if (fin.data?.key) {
    const got = await api('/api/files/' + fin.data.key, { token });
    ok('byte for byte after joining', Buffer.isBuffer(got.data) && got.data.equals(big), `${got.data?.length} vs ${big.length}`);
    const leftovers = new pg.Client({ connectionString: DB });
    await leftovers.connect();
    const parts = await leftovers.query('SELECT 1 FROM upload_parts WHERE upload_id=$1', [id]);
    ok('the parts are cleaned up', parts.rows.length === 0, String(parts.rows.length));
    await leftovers.end();
  }
} else {
  ok('a chunked upload returns an id', false, JSON.stringify(start.data).slice(0, 140));
}

console.log('\n── the whole point: a restart loses nothing ──');
await stop();
ok('the server starts again', await boot(), log.slice(-300));
const after = await api('/api/files/' + key, { token });
ok('the picture survived the restart', after.status === 200 && Buffer.isBuffer(after.data) && after.data.equals(PNG), String(after.status));
const signIn = await api('/api/auth/login', { method: 'POST', body: { username: 'store' + suffix, password: 'testpass123' } });
ok('the account survived too', signIn.status === 200 && !!signIn.data.token);

console.log('\n── deleting really deletes ──');
const del = await api('/api/files/' + key, { method: 'DELETE', token });
ok('the owner can delete it', del.status === 200, String(del.status));
const gone = await api('/api/files/' + key, { token });
ok('and it is gone', gone.status === 404, String(gone.status));
const check = new pg.Client({ connectionString: DB });
await check.connect();
const leftover = await check.query('SELECT 1 FROM upload_blobs WHERE key=$1', [key]);
ok('no orphan bytes left in the table', leftover.rows.length === 0);
await check.end();

await stop();
console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
process.exit(0);
