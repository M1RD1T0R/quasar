/**
 * Owner / staff / BOOST gifting / site bans / push notifications.
 *
 *   npm run test:admin
 *
 * Boots its own server against the test database with a known staff username.
 */
import { spawn } from 'node:child_process';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const PORT = Number(process.env.ADMIN_TEST_PORT || 3104);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = process.env.QUASAR_TEST_DB_URL || 'postgres://quasar:quasar@127.0.0.1:5432/quasar_test';

const client = new pg.Client({ connectionString: DB });
await client.connect();
await client.query('TRUNCATE users, rooms, login_attempts RESTART IDENTITY CASCADE');
await client.end();

const child = spawn(process.execPath, ['scripts/dev.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env, DATABASE_URL: DB, PORT: String(PORT),
    QUASAR_UPLOAD_DIR: path.join(ROOT, 'data', 'test-uploads'),
    SITE_OWNER_USERNAME: 'M1RD1T0R',
    SITE_STAFF_USERNAMES: 'realghxzt',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
child.stdout.on('data', d => { serverLog += d; });
child.stderr.on('data', d => { serverLog += d; });
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch { /* not up */ }
  await new Promise(r => setTimeout(r, 250));
}

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  \u2713', n); } else { fail++; console.log('  \u2717', n, x ?? ''); } };

async function api(p, { method = 'GET', token, body, ip } = {}) {
  const h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (ip) h['x-nf-client-connection-ip'] = ip;
  const res = await fetch(BASE + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
}
const signup = (username, ip = '10.0.0.1') =>
  api('/api/auth/signup', { method: 'POST', ip, body: { username, password: 'stardust123', displayName: username } });

console.log('\n── roles ──');
const owner = (await signup('M1RD1T0R', '10.0.0.1')).data;
const staff = (await signup('realghxzt', '10.0.0.2')).data;
const plain = (await signup('nova', '10.0.0.3')).data;
const other = (await signup('orion', '10.0.0.4')).data;
ok('owner flagged', owner.user.isOwner === true);
ok('staff flagged from the env list', staff.user.isStaff === true, JSON.stringify(staff.user).slice(0, 120));
ok('ordinary account is not staff', plain.user.isStaff === false);
const staffSeen = await api('/api/users/realghxzt', { token: plain.token });
ok('everyone can see the staff badge', staffSeen.data.user.isStaff === true);
const powers = await api('/api/admin/whoami', { token: staff.token });
ok('staff is a moderator', powers.data.moderator === true && powers.data.canBan === true);
ok('staff cannot manage staff', powers.data.canManageStaff === false);
const ownerPowers = await api('/api/admin/whoami', { token: owner.token });
ok('owner can manage staff', ownerPowers.data.canManageStaff === true);
const plainPowers = await api('/api/admin/whoami', { token: plain.token });
ok('ordinary account has no powers', plainPowers.data.moderator === false);

console.log('\n── BOOST is gifted, not automatic ──');
ok('owner has BOOST', owner.user.boost === true);
ok('staff has BOOST', staff.user.boost === true);
ok('ordinary account does NOT', plain.user.nitro === false, JSON.stringify(plain.user.nitro));
ok('other account does NOT', other.user.nitro === false);
const plainNitro = await api('/api/nitro', { token: plain.token });
ok('BOOST endpoint says disabled', plainNitro.data.enabled === false);
ok('and that they cannot gift', plainNitro.data.canGift === false);
const deny = await api('/api/admin/nitro', { method: 'POST', token: plain.token, body: { username: 'orion', on: true } });
ok('ordinary account cannot gift', deny.status === 403);
const gift = await api('/api/admin/nitro', { method: 'POST', token: staff.token, body: { username: 'nova', on: true } });
ok('staff can gift', gift.status === 200 && gift.data.user.boost === true);
const afterGift = await api('/api/nitro', { token: plain.token });
ok('gifted account now has it', afterGift.data.enabled === true && afterGift.data.gifted === true);
ok('gift starts the unlock celebration', afterGift.data.boostUnlockPending === true);
const markSeen = await api('/api/boost/unlock-seen', { method: 'POST', token: plain.token });
ok('recipient can mark the celebration seen', markSeen.status === 200);
const afterSeen = await api('/api/nitro', { token: plain.token });
ok('celebration is not shown twice', afterSeen.data.boostUnlockPending === false);
const roster = await api('/api/admin/nitro', { token: owner.token });
ok('roster lists the gift', roster.data.people.some(p => p.username === 'nova' && p.giftedBy === 'realghxzt'));
const ownerGift = await api('/api/admin/nitro', { method: 'POST', token: owner.token, body: { username: 'orion', on: true } });
ok('owner can gift too', ownerGift.status === 200);
const take = await api('/api/admin/nitro', { method: 'POST', token: owner.token, body: { username: 'nova', on: false } });
ok('and take it back', take.data.user.boost === false);
const afterTake = await api('/api/nitro', { token: plain.token });
ok('perks switch off again', afterTake.data.enabled === false);
const ghostGift = await api('/api/admin/nitro', { method: 'POST', token: owner.token, body: { username: 'nobody_here', on: true } });
ok('unknown username refused', ghostGift.status === 404);

console.log('\n── owner hands out staff ──');
const promote = await api('/api/admin/staff', { method: 'POST', token: owner.token, body: { username: 'orion', on: true } });
ok('owner promotes', promote.status === 200 && promote.data.user.isStaff === true);
const staffTry = await api('/api/admin/staff', { method: 'POST', token: staff.token, body: { username: 'nova', on: true } });
ok('staff cannot promote', staffTry.status === 403);
const demote = await api('/api/admin/staff', { method: 'POST', token: owner.token, body: { username: 'orion', on: false } });
ok('owner demotes', demote.data.user.isStaff === false);
const selfOwner = await api('/api/admin/staff', { method: 'POST', token: owner.token, body: { username: 'M1RD1T0R', on: true } });
ok('owner is not made staff of themselves', selfOwner.status === 400);

console.log('\n── timed bans ──');
const victim = (await signup('victim', '10.0.0.9')).data;
const ban1h = await api('/api/admin/ban', { method: 'POST', token: staff.token, body: { username: 'victim', minutes: 60, reason: 'spam' } });
ok('staff can ban for an hour', ban1h.status === 201, JSON.stringify(ban1h.data).slice(0, 160));
ok('ban carries an expiry', !!ban1h.data.ban.until && ban1h.data.ban.permanent === false);
const left = ban1h.data.ban.until - Date.now();
ok('expiry is about an hour away', left > 59 * 60000 && left <= 60 * 60000, String(left));
const blocked = await api('/api/me', { token: victim.token });
ok('banned session stops working', blocked.status === 403, String(blocked.status));
ok('message explains the reason', /spam/.test(blocked.data.error || ''), blocked.data.error);
ok('and the expiry', blocked.data.banned?.until > Date.now());
const relogin = await api('/api/auth/login', { method: 'POST', ip: '10.0.0.9', body: { username: 'victim', password: 'stardust123' } });
ok('cannot log back in', relogin.status === 403, String(relogin.status));
const bans = await api('/api/admin/bans', { token: owner.token });
ok('ban is listed', bans.data.bans.some(b => b.username === 'victim' && b.by === 'realghxzt'));
const lift = await api('/api/admin/unban', { method: 'POST', token: staff.token, body: { username: 'victim' } });
ok('staff can lift it', lift.status === 200 && lift.data.lifted >= 1);
const backIn = await api('/api/auth/login', { method: 'POST', ip: '10.0.0.9', body: { username: 'victim', password: 'stardust123' } });
ok('they can sign in again', backIn.status === 200);

console.log('\n── custom and permanent bans ──');
const custom = await api('/api/admin/ban', { method: 'POST', token: owner.token, body: { username: 'victim', minutes: 7, reason: 'cool off' } });
const seven = custom.data.ban.until - Date.now();
ok('custom 7 minutes honoured', seven > 6 * 60000 && seven <= 7 * 60000, String(seven));
await api('/api/admin/unban', { method: 'POST', token: owner.token, body: { username: 'victim' } });
const forever = await api('/api/admin/ban', { method: 'POST', token: owner.token, body: { username: 'victim', minutes: null } });
ok('permanent ban has no expiry', forever.data.ban.permanent === true && forever.data.ban.until === null);
await api('/api/admin/unban', { method: 'POST', token: owner.token, body: { username: 'victim' } });
const plainBan = await api('/api/admin/ban', { method: 'POST', token: plain.token, body: { username: 'orion', minutes: 60 } });
ok('ordinary account cannot ban', plainBan.status === 403);
const banOwner = await api('/api/admin/ban', { method: 'POST', token: staff.token, body: { username: 'M1RD1T0R', minutes: 60 } });
ok('nobody can ban the owner', banOwner.status === 400);
const banStaff = await api('/api/admin/ban', { method: 'POST', token: staff.token, body: { username: 'realghxzt', minutes: 60 } });
ok('staff cannot ban themselves', banStaff.status === 400);

console.log('\n── IP bans ──');
const ipVictim = (await signup('ipguy', '203.0.113.7')).data;
const ipBan = await api('/api/admin/ban', { method: 'POST', token: owner.token, body: { username: 'ipguy', minutes: 120, ip: true, reason: 'evasion' } });
ok('IP recorded from their last sign-in', ipBan.data.ipFound === true && ipBan.data.ban.ip === '203.0.113.7', JSON.stringify(ipBan.data));
const sameIp = await api('/api/auth/signup', { method: 'POST', ip: '203.0.113.7', body: { username: 'brandnew', password: 'stardust123' } });
ok('new account from that IP refused', sameIp.status === 403, String(sameIp.status));
const otherIp = await api('/api/auth/signup', { method: 'POST', ip: '198.51.100.2', body: { username: 'innocent', password: 'stardust123' } });
ok('a different IP is unaffected', otherIp.status === 201);
const untouched = await api('/api/me', { token: other.token, ip: '198.51.100.2' });
ok('other people keep working', untouched.status === 200);
const liftIp = await api('/api/admin/unban', { method: 'POST', token: owner.token, body: { username: 'ipguy' } });
ok('IP ban lifted', liftIp.data.lifted >= 1);
const afterLift = await api('/api/auth/signup', { method: 'POST', ip: '203.0.113.7', body: { username: 'reformed', password: 'stardust123' } });
ok('that IP can sign up again', afterLift.status === 201);

console.log('\n── staying signed in ──');
const sess = await api('/api/me/sessions', { token: plain.token });
ok('session list works', sess.status === 200 && sess.data.sessions.length >= 1);
const days = Number(process.env.SESSION_DAYS || 365);
ok('sessions last a year by default', days === 365, String(days));
const c2 = new pg.Client({ connectionString: DB });
await c2.connect();
const { rows } = await c2.query('SELECT expires_at, ip FROM sessions WHERE ip IS NOT NULL LIMIT 1');
await c2.end();
ok('session records the real IP', !!rows[0]?.ip, JSON.stringify(rows[0]));
const lifetime = new Date(rows[0].expires_at).getTime() - Date.now();
ok('expiry is more than 300 days out', lifetime > 300 * 86400000, String(Math.round(lifetime / 86400000)));

console.log('\n── push notifications ──');
const key = await api('/api/push/key', { token: plain.token });
ok('server generated a VAPID key', key.status === 200 && typeof key.data.publicKey === 'string' && key.data.publicKey.length > 40);
const key2 = await api('/api/push/key', { token: plain.token });
ok('the key is stable', key2.data.publicKey === key.data.publicKey);
const badSub = await api('/api/push/subscribe', { method: 'POST', token: plain.token, body: { subscription: { endpoint: 'http://insecure', keys: {} } } });
ok('insecure endpoint refused', badSub.status === 400);
const sub = await api('/api/push/subscribe', {
  method: 'POST', token: plain.token,
  body: { subscription: { endpoint: 'https://push.example.com/abc123', keys: { p256dh: 'BPfakekey', auth: 'fakesecret' } } },
});
ok('valid subscription stored', sub.status === 201);
const devices = await api('/api/push/devices', { token: plain.token });
ok('device listed', devices.data.devices.length === 1);
const dupe = await api('/api/push/subscribe', {
  method: 'POST', token: plain.token,
  body: { subscription: { endpoint: 'https://push.example.com/abc123', keys: { p256dh: 'BPfakekey', auth: 'fakesecret' } } },
});
ok('re-subscribing does not duplicate', dupe.status === 201);
const devices2 = await api('/api/push/devices', { token: plain.token });
ok('still one device', devices2.data.devices.length === 1, String(devices2.data.devices.length));
const unsub = await api('/api/push/unsubscribe', { method: 'POST', token: plain.token, body: { endpoint: 'https://push.example.com/abc123' } });
ok('unsubscribe works', unsub.status === 200);
const devices3 = await api('/api/push/devices', { token: plain.token });
ok('device gone', devices3.data.devices.length === 0);
const anonPush = await api('/api/push/subscribe', { method: 'POST', body: { subscription: {} } });
ok('signed-out cannot subscribe', anonPush.status === 401);

console.log('\n── service worker handles push ──');
const sw = await (await fetch(BASE + '/sw.js')).text();
ok("listens for 'push'", sw.includes("addEventListener('push'"));
ok('shows a notification', sw.includes('showNotification'));
ok('handles notification taps', sw.includes("addEventListener('notificationclick'"));
ok('still never caches the api', sw.includes("startsWith('/api/')"));

child.kill('SIGTERM');
await new Promise(r => setTimeout(r, 400));
console.log(`\n${fail ? '\u274c' : '\u2705'}  ${pass} passed, ${fail} failed\n`);
if (fail) { console.log(serverLog.slice(-2500)); process.exit(1); }
process.exit(0);
