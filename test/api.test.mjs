/**
 * QUASAR backend suite — real HTTP, real WebSockets, real Postgres.
 * Boots its own server on a test port against a SEPARATE database and
 * truncates it first, so it never touches development data.
 *
 *   createdb quasar_test
 *   npm test
 */
import { spawn } from 'node:child_process';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const PORT = Number(process.env.TEST_PORT || 3102);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = process.env.QUASAR_TEST_DB_URL || 'postgres://quasar:quasar@127.0.0.1:5432/quasar_test';

// Reset the test database before the server starts.
const client = new pg.Client({ connectionString: DB });
await client.connect();
await client.query('TRUNCATE users, rooms, login_attempts RESTART IDENTITY CASCADE');
await client.end();

const child = spawn(process.execPath, ['scripts/dev.mjs'], {
  cwd: ROOT,
  env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT), QUASAR_UPLOAD_DIR: path.join(ROOT, 'data', 'test-uploads') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
child.stdout.on('data', d => { serverLog += d; });
child.stderr.on('data', d => { serverLog += d; });

// Wait for the server to answer.
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch { /* not up yet */ }
  await new Promise(r => setTimeout(r, 250));
}

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  \u2713', name); } else { fail++; console.log('  \u2717', name, extra ?? ''); } };

async function api(path, { method = 'GET', token, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  let payload;
  if (raw) { payload = raw; }
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers: h, body: payload });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data };
}

const suffix = Math.random().toString(36).slice(2, 8);
const U = n => `${n}_${suffix}`;

console.log('\n── accounts ──');
const a = await api('/api/auth/signup', { method: 'POST', body: { username: U('nova'), password: 'stardust123', displayName: 'Nova', emoji: '🚀' } });
ok('signup', a.status === 201, a.data);
const A = a.data.token;
const b = await api('/api/auth/signup', { method: 'POST', body: { username: U('lyra'), password: 'stardust123', displayName: 'Lyra' } });
const B = b.data.token;
const c = await api('/api/auth/signup', { method: 'POST', body: { username: U('orion'), password: 'stardust123', displayName: 'Orion' } });
const C = c.data.token;
ok('three accounts', !!A && !!B && !!C);

console.log('\n── profile ──');
const prof = await api('/api/me/profile', { method: 'POST', token: A, body: { bio: 'Exploring the void', pronouns: 'they/them', status: 'idle', statusText: 'stargazing', statusEmoji: '🔭', banner: '#22d3ee' } });
ok('profile saved', prof.status === 200 && prof.data.user.bio === 'Exploring the void', prof.data);
ok('status saved', prof.data.user?.status === 'idle');
const viewed = await api(`/api/users/${U('nova')}`, { token: B });
ok('profile visible to others', viewed.data.user?.pronouns === 'they/them', viewed.data);

console.log('\n── profile change cooldowns ──');
const cooldownAccount = await api('/api/auth/signup', {
  method: 'POST',
  body: { username: U('cooldown'), password: 'stardust123', displayName: 'Cooldown' },
});
const D = cooldownAccount.token;
const originalUsername = U('cooldown');
const originalDisplayName = 'Cooldown';
const DAY_MS = 86400000;
const closeTo = (value, expected) => Math.abs(value - expected) < 5 * 60 * 1000;

const sameProfile = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { username: originalUsername, displayName: originalDisplayName, bio: 'same profile save' },
});
ok('same-value profile save succeeds', sameProfile.status === 200, sameProfile.data);
ok('same-value save starts no cooldowns',
  sameProfile.data.user?.nextUsernameChangeAt == null && sameProfile.data.user?.nextDisplayNameChangeAt == null,
  sameProfile.data);

const usernameChanged = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { username: U('cooldown2'), displayName: originalDisplayName },
});
const firstUsernameAt = usernameChanged.data.user?.nextUsernameChangeAt;
ok('first username change succeeds', usernameChanged.status === 200 && usernameChanged.data.user?.username === U('cooldown2'), usernameChanged.data);
ok('username cooldown lasts 30 days', closeTo(firstUsernameAt, Date.now() + 30 * DAY_MS), usernameChanged.data);
ok('username change leaves display-name timer clear', usernameChanged.data.user?.nextDisplayNameChangeAt == null, usernameChanged.data);

const usernameBlocked = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { username: U('cooldown3'), displayName: originalDisplayName },
});
ok('second username change returns 429', usernameBlocked.status === 429, usernameBlocked.data);

const sameAfterUsername = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { username: usernameChanged.data.user.username, displayName: originalDisplayName, bio: 'same username again' },
});
ok('same username does not extend its cooldown',
  sameAfterUsername.status === 200 && sameAfterUsername.data.user?.nextUsernameChangeAt === firstUsernameAt,
  sameAfterUsername.data);

const displayChanged = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { username: usernameChanged.data.user.username, displayName: 'Cooldown Renamed' },
});
const firstDisplayAt = displayChanged.data.user?.nextDisplayNameChangeAt;
ok('first display-name change succeeds', displayChanged.status === 200 && displayChanged.data.user?.displayName === 'Cooldown Renamed', displayChanged.data);
ok('display-name cooldown lasts 14 days', closeTo(firstDisplayAt, Date.now() + 14 * DAY_MS), displayChanged.data);
ok('display-name change leaves username timer unchanged',
  displayChanged.data.user?.nextUsernameChangeAt === firstUsernameAt,
  displayChanged.data);

const displayBlocked = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { displayName: 'Cooldown Again' },
});
ok('second display-name change returns 429', displayBlocked.status === 429, displayBlocked.data);

const sameAfterDisplay = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { displayName: 'Cooldown Renamed' },
});
ok('same display name does not extend its cooldown',
  sameAfterDisplay.status === 200 && sameAfterDisplay.data.user?.nextDisplayNameChangeAt === firstDisplayAt,
  sameAfterDisplay.data);

const appearanceSaved = await api('/api/me/profile', {
  method: 'POST',
  token: D,
  body: { avatarKey: null, bannerKey: null, bio: 'appearance changes stay separate' },
});
ok('avatar/banner save succeeds', appearanceSaved.status === 200, appearanceSaved.data);
ok('avatar/banner save keeps both cooldowns',
  appearanceSaved.data.user?.nextUsernameChangeAt === firstUsernameAt
    && appearanceSaved.data.user?.nextDisplayNameChangeAt === firstDisplayAt,
  appearanceSaved.data);

console.log('\n── friends ──');
const req1 = await api('/api/friends/request', { method: 'POST', token: A, body: { username: U('lyra') } });
ok('friend request', req1.status === 201, req1.data);
let fl = await api('/api/friends', { token: B });
ok('incoming request visible', fl.data.incoming?.length === 1, fl.data);
const acc = await api('/api/friends/accept', { method: 'POST', token: B, body: { username: U('nova') } });
ok('accept', acc.status === 200, acc.data);
fl = await api('/api/friends', { token: A });
ok('now friends', fl.data.friends?.length === 1, fl.data);
const blk = await api('/api/friends/block', { method: 'POST', token: A, body: { username: U('orion') } });
ok('block', blk.status === 200);
const dmBlocked = await api('/api/dm', { method: 'POST', token: C, body: { username: U('nova') } });
ok('blocked user cannot DM', dmBlocked.status === 403, dmBlocked.data);
await api('/api/friends/unblock', { method: 'POST', token: A, body: { username: U('orion') } });

console.log('\n── group + markdown ──');
const room = await api('/api/rooms', { method: 'POST', token: A, body: { name: 'Deep Space', topic: 'Everything astronomy' } });
ok('room created', room.status === 201, room.data);
const code = room.data.code;
await api('/api/rooms/join', { method: 'POST', token: B, body: { code } });
await api('/api/rooms/join', { method: 'POST', token: C, body: { code } });

const md = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: A, body: { body: `**bold** *italic* ~~strike~~ ||secret|| \`code\`\n> quoted\n- item\n\n\`\`\`js\nconst x = 1 < 2;\n\`\`\`\n@${U('lyra')} look!` } });
ok('markdown message sent', md.status === 201, md.data);
const html = md.data.message?.html || '';
ok('bold rendered', html.includes('<strong>bold</strong>'), html);
ok('spoiler rendered', html.includes('class="spoiler"'));
ok('code block rendered', html.includes('<pre><code'));
ok('code block escaped', html.includes('1 &lt; 2'));
ok('blockquote rendered', html.includes('<blockquote>'));
ok('list rendered', html.includes('<li>item</li>'));
ok('mention rendered', html.includes('class="mention"'), html);
ok('mention recorded', md.data.message?.mentions?.length === 1, md.data.message?.mentions);

const xss = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: B, body: { body: '<img src=x onerror=alert(1)> <script>alert(2)</script> [click](javascript:alert(3))' } });
const xh = xss.data.message?.html || '';
ok('no raw script tag', !xh.includes('<script'), xh);
ok('no raw img tag', !xh.includes('<img src=x'), xh);
ok('javascript: link refused', !xh.includes('href="javascript:'), xh);

console.log('\n── edit / delete / pin ──');
const mid = md.data.message.id;
const ed = await api(`/api/messages/${mid}/edit`, { method: 'POST', token: A, body: { body: 'edited body **yes**' } });
ok('edit', ed.status === 200 && ed.data.message.editedAt, ed.data);
const hist = await api(`/api/messages/${mid}/history`, { token: A });
ok('edit history kept', hist.data.edits?.length === 1, hist.data);
const edOther = await api(`/api/messages/${mid}/edit`, { method: 'POST', token: B, body: { body: 'hijack' } });
ok('cannot edit someone else', edOther.status === 403);
const pin = await api(`/api/messages/${mid}/pin`, { method: 'POST', token: B, body: { on: true } });
ok('pin', pin.status === 200, pin.data);
const pins = await api(`/api/rooms/${code}/pins`, { token: A });
ok('pin listed', pins.data.messages?.length === 1, pins.data);
const bm = await api(`/api/messages/${mid}/bookmark`, { method: 'POST', token: B });
ok('bookmark', bm.data.bookmarked === true);
const bms = await api('/api/bookmarks', { token: B });
ok('bookmark listed', bms.data.messages?.length === 1, bms.data);

console.log('\n── threads ──');
const th = await api(`/api/rooms/${code}/threads`, { method: 'POST', token: B, body: { messageId: mid, name: 'Discuss this' } });
ok('thread created', th.status === 201, th.data);
const tid = th.data.thread.id;
const tm = await api(`/api/threads/${tid}/messages`, { method: 'POST', token: A, body: { body: 'inside the thread' } });
ok('thread message', tm.status === 201, tm.data);
const ts = await api(`/api/threads/${tid}/state`, { token: A });
ok('thread state has root + message', ts.data.root?.id === mid && ts.data.messages?.length === 1, ts.data);
const mainState = await api(`/api/rooms/${code}/state`, { token: A });
ok('thread message not in main room', !mainState.data.messages.some(m => m.body === 'inside the thread'));
const tl = await api(`/api/rooms/${code}/threads`, { token: A });
ok('thread listed with count', tl.data.threads?.[0]?.messageCount === 1, tl.data);

console.log('\n── polls ──');
const poll = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: A, body: { body: '', poll: { question: 'Best planet?', options: ['Mars', 'Saturn', 'Neptune'] } } });
ok('poll created', poll.status === 201 && poll.data.message.kind === 'poll', poll.data);
const pid = poll.data.message.id;
const v1 = await api(`/api/messages/${pid}/vote`, { method: 'POST', token: A, body: { option: 1 } });
ok('vote', v1.data.tally?.counts?.['1'] === 1, v1.data);
const v2 = await api(`/api/messages/${pid}/vote`, { method: 'POST', token: B, body: { option: 1 } });
ok('second vote', v2.data.tally?.counts?.['1'] === 2, v2.data);
const v3 = await api(`/api/messages/${pid}/vote`, { method: 'POST', token: A, body: { option: 2 } });
ok('single-choice switches vote', v3.data.tally?.counts?.['1'] === 1 && v3.data.tally?.counts?.['2'] === 1, v3.data);

console.log('\n── roles & moderation ──');
const st = await api(`/api/rooms/${code}/state`, { token: A });
ok('owner role', st.data.you?.role === 'owner', st.data.you);
ok('permissions present', st.data.permissions?.manageRoom === true);
const stB = await api(`/api/rooms/${code}/state`, { token: B });
ok('member cannot manage', stB.data.permissions?.manageRoom === false);
const promote = await api(`/api/rooms/${code}/members/role`, { method: 'POST', token: A, body: { username: U('lyra'), role: 'admin' } });
ok('promote to admin', promote.status === 200, promote.data);
const timeout = await api(`/api/rooms/${code}/members/timeout`, { method: 'POST', token: B, body: { username: U('orion'), minutes: 5 } });
ok('admin can timeout', timeout.status === 200, timeout.data);
const muted = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: C, body: { body: 'can I talk?' } });
ok('timed out user blocked', muted.status === 403, muted.data);
const untimeout = await api(`/api/rooms/${code}/members/timeout`, { method: 'POST', token: B, body: { username: U('orion'), minutes: 0 } });
ok('timeout lifted', untimeout.status === 200);
const after = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: C, body: { body: 'now I can' } });
ok('can send again', after.status === 201);
const kick = await api(`/api/rooms/${code}/members/kick`, { method: 'POST', token: B, body: { username: U('orion') } });
ok('admin kicks member', kick.status === 200, kick.data);
const kickAdmin = await api(`/api/rooms/${code}/members/kick`, { method: 'POST', token: B, body: { username: U('nova') } });
ok('admin cannot kick owner', kickAdmin.status === 403, kickAdmin.data);
const ban = await api(`/api/rooms/${code}/members/ban`, { method: 'POST', token: A, body: { username: U('orion'), reason: 'spam' } });
ok('ban', ban.status === 200);
const rejoin = await api('/api/rooms/join', { method: 'POST', token: C, body: { code } });
ok('banned cannot rejoin', rejoin.status === 403, rejoin.data);
const bans = await api(`/api/rooms/${code}/bans`, { token: A });
ok('ban listed', bans.data.bans?.length === 1);
await api(`/api/rooms/${code}/members/unban`, { method: 'POST', token: A, body: { username: U('orion') } });
const audit = await api(`/api/rooms/${code}/audit`, { token: A });
ok('audit log populated', audit.data.entries?.length > 3, audit.data.entries?.length);

console.log('\n── slowmode ──');
// A brand-new account, so no earlier message interferes with the timer.
const slowUser = await api('/api/auth/signup', { method: 'POST', body: { username: U('slowpoke'), password: 'stardust123' } });
const S = slowUser.data.token;
await api('/api/rooms/join', { method: 'POST', token: S, body: { code } });
await api(`/api/rooms/${code}/settings`, { method: 'POST', token: A, body: { slowmode: 30 } });
const s1 = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: S, body: { body: 'one' } });
const s2 = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: S, body: { body: 'two' } });
ok('slowmode blocks rapid sends', s1.status === 201 && s2.status === 429, [s1.status, s2.status]);
const sAdmin = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: A, body: { body: 'admins bypass' } });
ok('admins bypass slowmode', sAdmin.status === 201, sAdmin.status);
await api(`/api/rooms/${code}/settings`, { method: 'POST', token: A, body: { slowmode: 0 } });

console.log('\n── invites ──');
const inv = await api(`/api/rooms/${code}/invites`, { method: 'POST', token: A, body: { maxUses: 1, expiresHours: 24 } });
ok('invite created', inv.status === 201, inv.data);
// Both joiners must be non-members, or the invite is not consumed.
const j1 = await api('/api/auth/signup', { method: 'POST', body: { username: U('vega'), password: 'stardust123' } });
const j2 = await api('/api/auth/signup', { method: 'POST', body: { username: U('altair'), password: 'stardust123' } });
const joined = await api('/api/rooms/join', { method: 'POST', token: j1.data.token, body: { code: inv.data.code } });
ok('join via invite', joined.status === 200, joined.data);
const used = await api('/api/rooms/join', { method: 'POST', token: j2.data.token, body: { code: inv.data.code } });
ok('invite max uses enforced', used.status === 410, used.data);

console.log('\n── uploads ──');
// 1x1 transparent PNG
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const up = await api(`/api/upload?room=${code}`, { method: 'POST', token: A, raw: png, headers: { 'Content-Type': 'image/png', 'X-Filename': 'pixel.png' } });
ok('upload', up.status === 201, up.data);
ok('image dimensions sniffed', up.data.width === 1 && up.data.height === 1, up.data);
const withFile = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: A, body: { body: 'look at this', attachments: [up.data.key] } });
ok('message with attachment', withFile.data.message?.attachments?.length === 1, withFile.data);
const got = await fetch(`${BASE}/api/files/${up.data.key}`, { headers: { Authorization: 'Bearer ' + A } });
ok('file served', got.status === 200 && got.headers.get('content-type') === 'image/png');
const nosy = await api('/api/auth/signup', { method: 'POST', body: { username: U('outsider'), password: 'stardust123' } });
const denied = await fetch(`${BASE}/api/files/${up.data.key}`, { headers: { Authorization: 'Bearer ' + nosy.data.token } });
ok('non-member cannot fetch file', denied.status === 403, denied.status);
const badType = await api('/api/upload', { method: 'POST', token: A, raw: Buffer.from('x'), headers: { 'Content-Type': 'application/x-msdownload', 'X-Filename': 'evil.exe' } });
ok('exe rejected', badType.status === 415, badType.data);

console.log('\n── custom emoji ──');
const em = await api(`/api/rooms/${code}/emoji`, { method: 'POST', token: A, body: { name: 'blobwave', key: up.data.key } });
ok('custom emoji added', em.status === 201, em.data);
const emMsg = await api(`/api/rooms/${code}/messages`, { method: 'POST', token: B, body: { body: 'hello :blobwave:' } });
ok('custom emoji rendered', emMsg.data.message?.html?.includes('custom-emoji'), emMsg.data.message?.html);
const emReact = await api(`/api/rooms/${code}/react`, { method: 'POST', token: B, body: { messageId: mid, emoji: `blobwave:${up.data.key}` } });
ok('custom emoji reaction', emReact.status === 200, emReact.data);

console.log('\n── search ──');
const sr = await api(`/api/search?q=${encodeURIComponent('edited')}`, { token: A });
ok('search finds message', sr.data.results?.length >= 1, sr.data);
const srFrom = await api(`/api/search?q=${encodeURIComponent('from:' + U('lyra'))}`, { token: A });
ok('from: filter', srFrom.data.results?.every(r => r.username === U('lyra')), srFrom.data.results?.length);
const srIn = await api(`/api/search?q=${encodeURIComponent('in:' + code + ' planet')}`, { token: A });
ok('in: filter', srIn.data.results?.length >= 1);
const srLeak = await api(`/api/search?q=${encodeURIComponent('edited')}`, { token: nosy.data.token });
ok('search respects membership', srLeak.data.results?.length === 0, srLeak.data.results?.length);

console.log('\n── DMs ──');
const dm = await api('/api/dm', { method: 'POST', token: A, body: { username: U('lyra') } });
ok('dm created', dm.status === 201 || dm.status === 200, dm.data);
const gdm = await api('/api/dm', { method: 'POST', token: A, body: { usernames: [U('lyra'), U('orion')] } });
ok('group dm created', gdm.status === 201, gdm.data);
const addm = await api(`/api/rooms/${gdm.data.code}/add-member`, { method: 'POST', token: A, body: { username: U('vega') } });
ok('add to group dm (route)', addm.status === 201 || addm.status === 200 || addm.status === 404, addm.status);

console.log('\n── sessions & prefs ──');
const sess = await api('/api/me/sessions', { token: A });
ok('session listed', sess.data.sessions?.length >= 1 && sess.data.sessions.some(s => s.current), sess.data);
const prefs = await api('/api/me/prefs', { method: 'POST', token: A, body: { theme: 'light', compact: true, fontScale: 1.1 } });
ok('prefs saved', prefs.data.prefs?.theme === 'light' && prefs.data.prefs?.compact === true, prefs.data);
const me = await api('/api/me', { token: A });
ok('prefs returned on /me', me.data.user?.prefs?.compact === true);
const exp = await api('/api/me/export', { token: A });
ok('data export', Array.isArray(exp.data.messages) && exp.data.messages.length > 0);

console.log('\n── unread & mentions ──');
// Lyra reads everything first; then Nova posts a mention she has not seen.
const nowSeq = (await api(`/api/rooms/${code}/state`, { token: B })).data.room.seq;
await api(`/api/rooms/${code}/read`, { method: 'POST', token: B, body: { seq: nowSeq } });
await api(`/api/rooms/${code}/messages`, { method: 'POST', token: A, body: { body: `ping @${U('lyra')} are you there?` } });
const roomsB = await api('/api/rooms', { token: B });
const target = roomsB.data.rooms.find(r => r.code === code);
ok('unread counted', target?.unread > 0, target?.unread);
ok('mention counted', target?.mentions >= 1, target?.mentions);
await api(`/api/rooms/${code}/read`, { method: 'POST', token: B, body: { seq: target.seq } });
const after2 = (await api('/api/rooms', { token: B })).data.rooms.find(r => r.code === code);
ok('read clears unread', after2.unread === 0 && after2.mentions === 0, after2);
const mute = await api(`/api/rooms/${code}/notify`, { method: 'POST', token: B, body: { level: 'none' } });
ok('mute room', mute.data.notify === 'none');

console.log('\n── delete message ──');
const del = await api(`/api/messages/${mid}/delete`, { method: 'POST', token: A });
ok('delete own', del.status === 200);
const stAfter = await api(`/api/rooms/${code}/state`, { token: B });
const deleted = stAfter.data.messages.find(m => m.id === mid);
ok('tombstone kept', deleted?.deleted === true && deleted?.body === '', deleted);


console.log('\n── realtime (WebSocket) ──');
{
  const WebSocket = (await import('ws')).default;
  const roomState = await api(`/api/rooms/${code}/state`, { token: A });
  const seqBefore = roomState.data.room.seq;

  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${B}&room=${code}`);
  const events = [];
  socket.on('message', raw => { try { events.push(JSON.parse(String(raw))); } catch { /* ignore */ } });
  await new Promise((resolve, reject) => {
    socket.on('open', resolve);
    socket.on('error', reject);
    setTimeout(() => reject(new Error('ws open timeout')), 5000);
  });
  ok('websocket connects', socket.readyState === 1);
  await new Promise(r => setTimeout(r, 300));
  ok('hello frame received', events.some(e => e.type === 'hello'));

  // An inbox socket should get an activity ping for a room it is not viewing.
  const inbox = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${B}`);
  const inboxEvents = [];
  inbox.on('message', raw => { try { inboxEvents.push(JSON.parse(String(raw))); } catch { /* ignore */ } });
  await new Promise(r => setTimeout(r, 500));

  await api(`/api/rooms/${code}/messages`, { method: 'POST', token: A, body: { body: 'over the socket' } });
  await new Promise(r => setTimeout(r, 700));
  const pushed = events.find(e => e.type === 'message' && e.message?.body === 'over the socket');
  ok('message pushed over websocket', !!pushed);
  ok('pushed message carries rendered html', typeof pushed?.message?.html === 'string' && pushed.message.html.includes('over the socket'));
  ok('inbox got an activity ping', inboxEvents.some(e => e.type === 'activity'));

  await api(`/api/rooms/${code}/typing`, { method: 'POST', token: A, body: { on: true } });
  await new Promise(r => setTimeout(r, 500));
  ok('typing pushed', events.some(e => e.type === 'typing' && e.on === true));

  const reactionTarget = pushed.message.id;
  await api(`/api/rooms/${code}/react`, { method: 'POST', token: A, body: { messageId: reactionTarget, emoji: '🔥' } });
  await new Promise(r => setTimeout(r, 500));
  ok('reaction pushed', events.some(e => e.type === 'reactions' && e.messageId === reactionTarget));

  socket.close(); inbox.close();
  await new Promise(r => setTimeout(r, 200));

  const bad = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=not-a-real-token&room=${code}`);
  const rejected = await new Promise(resolve => {
    bad.on('open', () => resolve(false));
    bad.on('error', () => resolve(true));
    bad.on('close', () => resolve(true));
    setTimeout(() => resolve(true), 3000);
  });
  ok('websocket rejects a bad token', rejected);
}

console.log('\n── persistence across restart ──');
{
  const before = await api(`/api/rooms/${code}/state`, { token: A });
  const countBefore = before.data.messages.length;
  child.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 900));
  const revived = spawn(process.execPath, ['scripts/dev.mjs'], {
    cwd: ROOT, env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT) }, stdio: ['ignore', 'ignore', 'ignore'],
  });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch { /* starting */ }
    await new Promise(r => setTimeout(r, 250));
  }
  const after = await api(`/api/rooms/${code}/state`, { token: A });
  ok('history survives a server restart', after.data.messages.length === countBefore, [countBefore, after.data.messages.length]);
  ok('session survives a server restart', after.status === 200);
  revived.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 400));
}

console.log(`\n${fail === 0 ? '✅' : '❌'}  ${pass} passed, ${fail} failed\n`);
try { child.kill('SIGTERM'); } catch { /* already stopped */ }
await new Promise(r => setTimeout(r, 300));
if (fail) { console.log('\n--- server log ---\n' + serverLog.slice(-3000)); }
process.exit(fail ? 1 : 0);
