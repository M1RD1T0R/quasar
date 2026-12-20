/**
 * Free Nitro suite — real HTTP against its own server and the test database.
 *
 *   npm run test:nitro
 *
 * Covers the perks that were added: the badge, chunked big-file uploads,
 * picture banners, custom emoji in every chat, and the Android assetlinks file.
 */
import { spawn } from 'node:child_process';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const PORT = Number(process.env.NITRO_TEST_PORT || 3103);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = process.env.QUASAR_TEST_DB_URL || 'postgres://quasar:quasar@127.0.0.1:5432/quasar_test';
const FINGERPRINT = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';

const SUFFIX = Math.random().toString(36).slice(2, 8);

const client = new pg.Client({ connectionString: DB });
await client.connect();
await client.query('TRUNCATE users, rooms, login_attempts RESTART IDENTITY CASCADE');
await client.end();

const child = spawn(process.execPath, ['scripts/dev.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env, DATABASE_URL: DB, PORT: String(PORT),
    QUASAR_UPLOAD_DIR: path.join(ROOT, 'data', 'test-uploads'),
    ANDROID_CERT_FINGERPRINTS: FINGERPRINT,
    ANDROID_PACKAGE_NAME: 'app.netlify.quasar_chats.twa',
    SITE_OWNER_USERNAME: `nova_${SUFFIX}`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
child.stdout.on('data', d => { serverLog += d; });
child.stderr.on('data', d => { serverLog += d; });
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch { /* not up yet */ }
  await new Promise(r => setTimeout(r, 250));
}

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  \u2713', name); } else { fail++; console.log('  \u2717', name, extra ?? ''); } };

async function api(p, { method = 'GET', token, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers: h, body: payload });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data };
}

const suffix = SUFFIX;
const U = n => `${n}_${suffix}`;
const signup = async n => (await api('/api/auth/signup', { method: 'POST', body: { username: U(n), password: 'stardust123', displayName: n } })).data;

console.log('\n── the badge ──');
const a = await signup('nova');       // the site owner in this run → holds Nitro
const b = await signup('orion');      // ordinary account → no Nitro
ok('owner holds nitro', a.user?.nitro === true);
ok('ordinary account does not', b.user?.nitro === false, String(b.user?.nitro));
const looked = await api('/api/users/' + U('nova'), { token: b.token });
ok('other people can see it', looked.data.user?.nitro === true);
const bLimits = await api('/api/nitro', { token: b.token });
ok('ordinary account keeps the 8 MB cap', bLimits.data.uploads?.maxBytes === 8 * 1024 * 1024, JSON.stringify(bLimits.data.uploads));
ok('ordinary account keeps 200 MB quota', bLimits.data.uploads?.quotaMb === 200);
ok('ordinary account keeps 50 emoji', bLimits.data.emojiPerRoom === 50);
ok('ordinary account cannot use emoji everywhere', bLimits.data.emojiAnywhere === false);
const perks = await api('/api/nitro', { token: a.token });
ok('nitro endpoint answers', perks.status === 200 && perks.data.enabled === true);
ok('reports unlimited uploads', perks.data.uploads?.unlimited === true && perks.data.uploads?.quotaUnlimited === true, JSON.stringify(perks.data.uploads));
ok('reports 4 MB parts', perks.data.uploads?.partBytes === 4 * 1024 * 1024);
ok('reports no Nitro storage quota', perks.data.uploads?.quotaMb === null);
ok('reports 200 emoji per chat', perks.data.emojiPerRoom === 200);
ok('reports 4000 character messages', perks.data.messageChars === 4000);

console.log('\n── big files travel in parts ──');
const size = 9 * 1024 * 1024 + 1234;                     // 3 parts, uneven tail
const bytes = Buffer.alloc(size);
for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
const start = await api('/api/upload/start', {
  token: a.token, method: 'POST', body: { filename: 'clip.mp4', mime: 'video/mp4', size },
});
ok('start reserves an upload', start.status === 201 && !!start.data.uploadId);
ok('splits into 3 parts', start.data.parts === 3, start.data.parts);
const partStatuses = [];
for (let i = 0; i < start.data.parts; i++) {
  const chunk = bytes.subarray(i * start.data.partSize, Math.min(size, (i + 1) * start.data.partSize));
  const r = await api(`/api/upload/part?id=${start.data.uploadId}&index=${i}`, {
    token: a.token, method: 'POST', raw: chunk, headers: { 'Content-Type': 'application/octet-stream' },
  });
  partStatuses.push(r.status);
}
ok('every part accepted', partStatuses.every(s => s === 200), partStatuses.join(','));
const finished = await api('/api/upload/finish', { token: a.token, method: 'POST', body: { uploadId: start.data.uploadId } });
ok('finish completes the file', finished.status === 201 && finished.data.size === size, JSON.stringify(finished.data).slice(0, 120));
ok('keeps the filename', finished.data.filename === 'clip.mp4');
ok('keeps the type', finished.data.mime === 'video/mp4');
const back = await api('/api/files/' + finished.data.key, { token: a.token });
ok('download is byte-identical', back.status === 200 && Buffer.isBuffer(back.data) && back.data.equals(bytes));
const ranged = await fetch(BASE + '/api/files/' + finished.data.key, {
  headers: { Authorization: 'Bearer ' + a.token, Range: 'bytes=100-199' },
});
const rangedBytes = Buffer.from(await ranged.arrayBuffer());
ok('range request returns part of the file', ranged.status === 206 && rangedBytes.equals(bytes.subarray(100, 200)), String(ranged.status));
const retry = await api('/api/upload/finish', { token: a.token, method: 'POST', body: { uploadId: start.data.uploadId } });
ok('finish can be retried safely', retry.status === 200 && retry.data.key === finished.data.key, JSON.stringify(retry.data).slice(0, 120));

console.log('\n── upload guards ──');
const ordinaryMkv = await api('/api/upload/start', {
  token: b.token, method: 'POST', body: { filename: 'holiday.mkv', mime: 'video/mkv', size: 1024 },
});
ok('ordinary accounts can send MKV', ordinaryMkv.status === 201, JSON.stringify(ordinaryMkv.data).slice(0, 140));
if (ordinaryMkv.status === 201) {
  await api('/api/upload/abort', { method: 'POST', token: b.token, body: { uploadId: ordinaryMkv.data.uploadId } });
}
const inferredMkv = await api('/api/upload/start', {
  token: b.token, method: 'POST', body: { filename: 'movie.mkv', mime: '', size: 1024 },
});
ok('MKV type is inferred from the filename', inferredMkv.status === 201, JSON.stringify(inferredMkv.data).slice(0, 140));
if (inferredMkv.status === 201) {
  await api('/api/upload/abort', { method: 'POST', token: b.token, body: { uploadId: inferredMkv.data.uploadId } });
}
const huge = await api('/api/upload/start', {
  token: a.token, method: 'POST', body: { filename: 'huge.zip', mime: 'application/zip', size: 500 * 1024 * 1024 },
});
ok('500 MB Nitro upload starts', huge.status === 201 && huge.data.parts === 125000, JSON.stringify(huge.data).slice(0, 120));
await api('/api/upload/abort', { token: a.token, method: 'POST', body: { uploadId: huge.data.uploadId } });
const badType = await api('/api/upload/start', {
  token: a.token, method: 'POST', body: { filename: 'x.exe', mime: 'application/x-msdownload', size: 1024 },
});
ok('unsupported type refused', badType.status === 415);
const small = await api('/api/upload/start', {
  token: a.token, method: 'POST', body: { filename: 'two.bin', mime: 'application/zip', size: 5 * 1024 * 1024 },
});
await api(`/api/upload/part?id=${small.data.uploadId}&index=0`, {
  token: a.token, method: 'POST', raw: Buffer.alloc(4 * 1024 * 1024, 1), headers: { 'Content-Type': 'application/octet-stream' },
});
const incomplete = await api('/api/upload/finish', { token: a.token, method: 'POST', body: { uploadId: small.data.uploadId } });
ok('missing part refused', incomplete.status === 409);
const stolen = await api('/api/upload/finish', { token: b.token, method: 'POST', body: { uploadId: small.data.uploadId } });
ok('another account cannot finish it', stolen.status === 404);
const badIndex = await api(`/api/upload/part?id=${small.data.uploadId}&index=99`, {
  token: a.token, method: 'POST', raw: Buffer.alloc(1024, 2), headers: { 'Content-Type': 'application/octet-stream' },
});
ok('part number out of range refused', badIndex.status === 400);
const aborted = await api('/api/upload/abort', { token: a.token, method: 'POST', body: { uploadId: small.data.uploadId } });
ok('abort works', aborted.status === 200);
const afterAbort = await api('/api/upload/finish', { token: a.token, method: 'POST', body: { uploadId: small.data.uploadId } });
ok('aborted upload is gone', afterAbort.status === 404);
const anon = await api('/api/upload/start', { method: 'POST', body: { filename: 'x.png', mime: 'image/png', size: 10 } });
ok('signed-out upload refused', anon.status === 401);

console.log('\n── APK files ──');
const apkStart = await api('/api/upload/start', {
  token: a.token, method: 'POST', body: { filename: 'quasar.apk', mime: 'application/octet-stream', size: 1024 },
});
ok('Nitro can start an APK upload', apkStart.status === 201, JSON.stringify(apkStart.data).slice(0, 160));
if (apkStart.status === 201) {
  const apkPart = await api(`/api/upload/part?id=${apkStart.data.uploadId}&index=0`, {
    token: a.token, method: 'POST', raw: Buffer.alloc(1024, 3), headers: { 'Content-Type': 'application/octet-stream' },
  });
  ok('APK chunk accepted', apkPart.status === 200, String(apkPart.status));
  const apkDone = await api('/api/upload/finish', { token: a.token, method: 'POST', body: { uploadId: apkStart.data.uploadId } });
  ok('APK upload finishes', apkDone.status === 201, JSON.stringify(apkDone.data).slice(0, 160));
  ok('APK MIME is normalized', apkDone.data.mime === 'application/vnd.android.package-archive', String(apkDone.data.mime));
} else {
  ok('APK chunk accepted', false, 'upload did not start');
  ok('APK upload finishes', false, 'upload did not start');
  ok('APK MIME is normalized', false, 'upload did not start');
}
const apkFree = await api('/api/upload/start', {
  token: b.token, method: 'POST', body: { filename: 'quasar.apk', mime: 'application/octet-stream', size: 1024 },
});
ok('without Nitro APK is refused', apkFree.status === 403, String(apkFree.status));

console.log('\n── banner picture ──');
// A real 1x1 PNG.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const bannerUp = await api('/api/upload', {
  token: a.token, method: 'POST', raw: png, headers: { 'Content-Type': 'image/png', 'X-Filename': 'banner.png' },
});
ok('banner image uploads', bannerUp.status === 201);
const setBanner = await api('/api/me/profile', { token: a.token, method: 'POST', body: { bannerKey: bannerUp.data.key } });
ok('banner applied', setBanner.status === 200 && !!setBanner.data.user.bannerImage);
const seen = await api('/api/users/' + U('nova'), { token: b.token });
ok('friends see the banner picture', seen.data.user?.bannerImage === setBanner.data.user.bannerImage);
const bannerFile = await api('/api/files/' + bannerUp.data.key, { token: b.token });
ok('banner readable by others', bannerFile.status === 200);
const colourStill = await api('/api/me/profile', { token: a.token, method: 'POST', body: { banner: '#22d3ee' } });
ok('colour still settable', colourStill.data.user.banner === '#22d3ee' && !!colourStill.data.user.bannerImage);
const notImage = await api('/api/upload', {
  token: a.token, method: 'POST', raw: Buffer.from('hello'), headers: { 'Content-Type': 'text/plain', 'X-Filename': 'note.txt' },
});
const rejectBanner = await api('/api/me/profile', { token: a.token, method: 'POST', body: { bannerKey: notImage.data.key } });
ok('a text file cannot be a banner', rejectBanner.status === 400);
const someoneElses = await api('/api/me/profile', { token: b.token, method: 'POST', body: { bannerKey: bannerUp.data.key } });
ok('cannot borrow another account upload', someoneElses.status === 400);
const clearBanner = await api('/api/me/profile', { token: a.token, method: 'POST', body: { bannerKey: null } });
ok('banner picture removable', clearBanner.data.user.bannerImage === null);

console.log('\n── custom emoji in every chat ──');
const r1 = await api('/api/rooms', { token: a.token, method: 'POST', body: { name: 'Emoji home' } });
const r2 = await api('/api/rooms', { token: a.token, method: 'POST', body: { name: 'Other chat' } });
await api('/api/rooms/join', { token: b.token, method: 'POST', body: { code: r2.data.code } });
const emojiUp = await api('/api/upload', {
  token: a.token, method: 'POST', raw: png, headers: { 'Content-Type': 'image/png', 'X-Filename': 'blob.png' },
});
const added = await api(`/api/rooms/${r1.data.code}/emoji`, { token: a.token, method: 'POST', body: { name: 'blobwave', key: emojiUp.data.key } });
ok('emoji added in chat one', added.status === 201);
const posted = await api(`/api/rooms/${r2.data.code}/messages`, { token: a.token, method: 'POST', body: { body: 'hello :blobwave:' } });
ok('used in chat two', posted.status === 201);
ok('rendered as an image there', String(posted.data.message?.html || '').includes('custom-emoji'), posted.data.message?.html);
const reacted = await api(`/api/rooms/${r2.data.code}/react`, {
  token: a.token, method: 'POST', body: { messageId: posted.data.message.id, emoji: `blobwave:${emojiUp.data.key}` },
});
ok('nitro holder reacts with it in chat two', reacted.status === 200, JSON.stringify(reacted.data).slice(0, 120));
const bReact = await api(`/api/rooms/${r2.data.code}/react`, {
  token: b.token, method: 'POST', body: { messageId: posted.data.message.id, emoji: `blobwave:${emojiUp.data.key}` },
});
ok('without nitro that reaction is refused', bReact.status === 400, String(bReact.status));
const bPost = await api(`/api/rooms/${r2.data.code}/messages`, { token: b.token, method: 'POST', body: { body: 'me too :blobwave:' } });
ok('without nitro they cannot send it either', bPost.status === 403, String(bPost.status));
const bBanner = await api('/api/me/profile', { token: b.token, method: 'POST', body: { bannerKey: bannerUp.data.key } });
ok('without nitro no banner picture', bBanner.status === 400 || bBanner.status === 403, String(bBanner.status));
const bBig = await api('/api/upload/start', { token: b.token, method: 'POST', body: { filename: 'big.zip', mime: 'application/zip', size: 20 * 1024 * 1024 } });
ok('without nitro a 20 MB file is refused', bBig.status === 413, String(bBig.status));
const bLong = await api(`/api/rooms/${r2.data.code}/messages`, { token: b.token, method: 'POST', body: { body: 'x'.repeat(2500) } });
ok('without nitro messages cap at 2000', bLong.status === 400, String(bLong.status));
const list = await api('/api/emoji', { token: b.token });
ok('site-wide emoji list', list.status === 200 && list.data.emoji.some(e => e.name === 'blobwave'));
ok('list says where it came from', list.data.emoji[0]?.room === r1.data.code);
const ghost = await api(`/api/rooms/${r2.data.code}/react`, {
  token: b.token, method: 'POST', body: { messageId: posted.data.message.id, emoji: `nosuch:${emojiUp.data.key}` },
});
ok('unknown emoji still refused', ghost.status === 400);

console.log('\n── file storage is permanent ──');
const health = await (await fetch(BASE + '/api/health')).json();
ok('health reports the storage backend', !!health.storage?.backend, JSON.stringify(health.storage));
ok('storage write/read round-trip works', health.storage?.roundTrip === true, JSON.stringify(health.storage));
ok('says plainly when storage is temporary', health.storage.durable === true || /temporary disk/.test(health.storage.warning || ''));
// The probe must not leave junk behind.
const probeLeft = await api('/api/files/healthcheck-nope', { token: a.token });
ok('unknown file still 404s', probeLeft.status === 404);
const pic = await api('/api/upload', {
  token: a.token, method: 'POST', raw: png, headers: { 'Content-Type': 'image/png', 'X-Filename': 'keep.png' },
});
const readBack = await api('/api/files/' + pic.data.key, { token: a.token });
ok('an uploaded picture reads back', readBack.status === 200 && readBack.data.length === png.length);

console.log('\n── Android app link ──');
const links = await fetch(BASE + '/.well-known/assetlinks.json');
const linksBody = await links.json();
ok('assetlinks served without signing in', links.status === 200);
ok('is a JSON array', Array.isArray(linksBody));
ok('names the app package', linksBody[0]?.target?.package_name === 'app.netlify.quasar_chats.twa');
ok('carries the certificate fingerprint', linksBody[0]?.target?.sha256_cert_fingerprints?.[0] === FINGERPRINT);
ok('delegates url handling', linksBody[0]?.relation?.[0] === 'delegate_permission/common.handle_all_urls');
ok('json content type', (links.headers.get('content-type') || '').includes('json'));

console.log('\n── installable app files ──');
for (const [name, p] of [['manifest', '/manifest.webmanifest'], ['service worker', '/sw.js'],
  ['192 icon', '/icons/icon-192.png'], ['512 icon', '/icons/icon-512.png'], ['maskable icon', '/icons/icon-maskable-512.png']]) {
  const r = await fetch(BASE + p);
  ok(name + ' served', r.status === 200);
}
const man = await (await fetch(BASE + '/manifest.webmanifest')).json();
ok('manifest names QUASAR', man.short_name === 'QUASAR');
ok('manifest is standalone', man.display === 'standalone');
ok('manifest has a 512 icon', man.icons.some(i => i.sizes === '512x512'));
ok('manifest has a maskable icon', man.icons.some(i => i.purpose === 'maskable'));
const sw = await (await fetch(BASE + '/sw.js')).text();
ok('worker never caches the api', sw.includes("startsWith('/api/')"));
ok('worker never caches websockets', sw.includes("startsWith('/ws')"));

child.kill('SIGTERM');
await new Promise(r => setTimeout(r, 400));
console.log(`\n${fail ? '\u274c' : '\u2705'}  ${pass} passed, ${fail} failed\n`);
if (fail) { console.log(serverLog.slice(-2000)); process.exit(1); }
process.exit(0);
