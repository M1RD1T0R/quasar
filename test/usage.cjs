/**
 * Credit-saving behaviour. Netlify's free plan is metered, so the app must go
 * quiet when nobody is looking at it and must not re-download itself on every
 * open. These checks count real requests.
 *
 *   npm run test:usage     (dev server on :3000, fresh database)
 */
const { chromium, request } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const api = await request.newContext();
  const j = async (p, { method = 'GET', token, body } = {}) => {
    const h = {};
    if (token) h.Authorization = 'Bearer ' + token;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await api.fetch(BASE + p, { method, headers: h, data: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: r.status(), data: await r.json().catch(() => null) };
  };

  console.log('\n── the service worker ──');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  ok('cache version is stamped by the build', /const VERSION = 'quasar-[0-9a-f]{12}'/.test(sw), sw.match(/const VERSION = '[^']*'/)?.[0]);
  ok('static files are cache first', /caches\.match\(req\)\.then\(hit => \{\s*if \(hit\) return hit;/.test(sw));
  ok('api is still never cached', /isPrivate\(url\)\) return;/.test(sw));
  ok('websockets are still never cached', /pathname\.startsWith\('\/ws'\)/.test(sw));
  ok('navigations stay network first', /req\.mode === 'navigate'/.test(sw));
  const build = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build.mjs'), 'utf8');
  ok('the build hashes the public folder', /stampServiceWorker/.test(build) && /createHash\('sha256'\)/.test(build));
  ok('the hash skips sw.js itself', /if \(full === swPath\) continue;/.test(build));

  console.log('\n── polling rules ──');
  const rt = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'realtime.js'), 'utf8');
  ok('polling starts at 4s, not 2s', /POLL_MIN = 4000/.test(rt));
  ok('quiet chats back off to 30s', /POLL_MAX = 30_000/.test(rt));
  ok('polling stops when out of sight', /if \(!visible\(\)\) return;/.test(rt));
  ok('reconnects back off', /RETRY_MAX = 60_000/.test(rt) && /roomRetryDelay \* 1\.7/.test(rt));
  ok('inbox reconnects back off too', /inboxRetryDelay \* 1\.7/.test(rt));
  ok('resume and pause are exported', /export function resumeRealtime/.test(rt) && /export function pauseRealtime/.test(rt));
  const main = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'main.js'), 'utf8');
  ok('safety net slowed to 60s', /\}, 60_000\);/.test(main));
  ok('safety net skipped when the socket is live', /!hasLiveInbox\(\)\) refreshRooms\(\)/.test(main));
  ok('visibility change is handled', /addEventListener\('visibilitychange'/.test(main));
  ok('syncState reports whether anything changed', /return S\.seq !== seq0 \|\| S\.rev !== rev0/.test(main));

  console.log('\n── a real account, measured ──');
  const suffix = Date.now().toString(36);
  const name = 'usage' + suffix;
  const me = await j('/api/auth/signup', { method: 'POST', body: { username: name, password: 'testpass123', displayName: 'Usage' } });
  const room = await j('/api/rooms', { method: 'POST', token: me.data.token, body: { name: 'Quiet Room', kind: 'group' } });
  ok('account and room created', !!(me.data.token && room.data.code));

  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  const calls = [];
  p.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) calls.push(u.pathname + u.search); });

  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.click('#tabLogin');
  await p.fill('#authUsername', name);
  await p.fill('#authPassword', 'testpass123');
  await p.click('#authSubmit');
  await p.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
  await sleep(1500);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const nn70 = p.locator('.modal button', { hasText: 'Not now' }).first();
  if (await nn70.count()) { await nn70.click().catch(() => {}); await sleep(400); }
  await p.evaluate(code => { location.hash = '#/r/' + code; }, room.data.code);
  await p.waitForSelector('#viewChat:not(.hidden)', { timeout: 20000 });
  await sleep(3000);

  // With a live socket there should be no state polling at all.
  calls.length = 0;
  await sleep(12_000);
  const stateCalls = calls.filter(c => c.includes('/state')).length;
  ok('no state polling while the socket is live', stateCalls === 0, `${stateCalls} calls: ${calls.slice(0, 4).join(', ')}`);
  const roomCalls = calls.filter(c => c === '/api/rooms').length;
  ok('no 20-second room refresh any more', roomCalls <= 1, `${roomCalls} calls`);

  console.log('\n── forcing the polling fallback ──');
  // Break WebSockets so the app has to poll, then count.
  await p.evaluate(async () => {
    window.WebSocket = function () { throw new Error('blocked'); };
    const rt = await import('/js/realtime.js');
    rt.closeRoomSocket();
    rt.closeInbox();
    rt.startPolling();
  });
  await sleep(2000);
  calls.length = 0;
  await sleep(20_000);
  const polled = calls.filter(c => c.includes('/state')).length;
  ok('it does poll when sockets are blocked', polled > 0, String(polled));
  ok('but no more than 6 times in 20 seconds', polled <= 6, `${polled} in 20s`);
  console.log(`     (${polled} state requests in 20s — the old build did 10)`);

  console.log('\n── going out of sight ──');
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 }).catch(() => {});
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(1500);
  calls.length = 0;
  await sleep(15_000);
  ok('no requests at all while hidden', calls.length === 0, `${calls.length}: ${calls.slice(0, 5).join(', ')}`);

  console.log('\n── coming back ──');
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(2500);
  ok('it catches up on return', calls.length > 0, String(calls.length));
  ok('chat still works', await p.locator('#viewChat').isVisible());

  console.log('\n── nitro numbers agree ──');
  const n = await j('/api/nitro', { token: me.data.token });
  ok('a locked account is told 2000 characters', n.data.messageChars === 2000, String(n.data.messageChars));
  const posted = await j(`/api/rooms/${room.data.code}/messages`, { method: 'POST', token: me.data.token, body: { body: 'x'.repeat(2500) } });
  ok('and the server refuses more than that', posted.status === 400, String(posted.status));

  console.log('\n── console ──');
  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  await b.close();
  await api.dispose();
  console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
  if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();
