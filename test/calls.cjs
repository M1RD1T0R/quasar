/**
 * Voice calls, screen sharing and the computer layout.
 *
 *   npm run test:calls    (dev server on :3000, fresh database)
 *
 * Chromium runs with a fake microphone and a fake screen, so two real browser
 * pages set up a genuine WebRTC call against each other.
 */
const { chromium, request } = require('playwright');
const WebSocket = require('ws');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
const WS = BASE.replace(/^http/, 'ws') + '/ws';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const api = await request.newContext();
  const j = async (p, { method = 'GET', token, body } = {}) => {
    const h = {};
    if (token) h.Authorization = 'Bearer ' + token;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await api.fetch(BASE + p, { method, headers: h, data: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: r.status(), data: await r.json().catch(() => null) };
  };

  const s = Date.now().toString(36);
  const A = 'caller' + s, B = 'friend' + s, C = 'stranger' + s;
  const a = await j('/api/auth/signup', { method: 'POST', body: { username: A, password: 'testpass123', displayName: 'Ada' } });
  const b = await j('/api/auth/signup', { method: 'POST', body: { username: B, password: 'testpass123', displayName: 'Bo' } });
  const c = await j('/api/auth/signup', { method: 'POST', body: { username: C, password: 'testpass123', displayName: 'Cy' } });
  await j('/api/friends/request', { method: 'POST', token: a.data.token, body: { username: B } });
  await j('/api/friends/accept', { method: 'POST', token: b.data.token, body: { username: A } });
  const dm = await j('/api/dm', { method: 'POST', token: a.data.token, body: { usernames: [B] } });
  const code = dm.data.code;

  console.log('\n── the call config ──');
  // A brand-new context: the shared one already carries a session cookie.
  const fresh = await request.newContext();
  const anon = await fresh.fetch(BASE + '/api/calls/config');
  ok('an anonymous visitor cannot read it', anon.status() === 401, String(anon.status()));
  await fresh.dispose();
  const cfg = await j('/api/calls/config', { token: a.data.token });
  ok('it is offered to signed-in accounts', cfg.status === 200);
  ok('there is a STUN server', JSON.stringify(cfg.data.iceServers || []).includes('stun:'), JSON.stringify(cfg.data).slice(0, 120));
  ok('screen sharing is advertised', cfg.data.screenShare === true);

  console.log('\n── who may call whom ──');
  const socketFor = token => new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS}?token=${encodeURIComponent(token)}`);
    const events = [];
    ws.on('message', raw => { try { events.push(JSON.parse(String(raw))); } catch { /* ignore */ } });
    ws.on('open', () => resolve({ ws, events }));
    ws.on('error', reject);
  });
  const waitFor = (sock, pred, ms = 6000) => new Promise(resolve => {
    const t0 = Date.now();
    const tick = () => {
      const hit = sock.events.find(pred);
      if (hit) return resolve(hit);
      if (Date.now() - t0 > ms) return resolve(null);
      setTimeout(tick, 60);
    };
    tick();
  });
  const sa = await socketFor(a.data.token);
  const sb = await socketFor(b.data.token);
  const sc = await socketFor(c.data.token);

  sc.ws.send(JSON.stringify({ type: 'call', action: 'invite', callId: 'testbad001', to: String(a.data.user.id) }));
  const rejected = await waitFor(sc, e => e.type === 'call' && e.action === 'rejected');
  ok('a stranger cannot ring you', rejected?.reason === 'not-allowed', JSON.stringify(rejected));

  sa.ws.send(JSON.stringify({ type: 'call', action: 'invite', callId: 'testgood001', to: String(b.data.user.id) }));
  const invited = await waitFor(sb, e => e.type === 'call' && e.action === 'invite');
  ok('a friend can ring you', !!invited, JSON.stringify(invited));
  ok('the ringing card knows who calls', invited?.caller?.displayName === 'Ada', JSON.stringify(invited?.caller));
  const ack = await waitFor(sa, e => e.type === 'call' && e.action === 'invited');
  ok('the caller is told to start the offer', !!ack);
  sa.ws.send(JSON.stringify({ type: 'call', action: 'signal', callId: 'testgood001', to: String(b.data.user.id), sdp: { type: 'offer', sdp: 'v=0 fake' } }));
  const relayed = await waitFor(sb, e => e.type === 'call' && e.action === 'signal');
  ok('signalling is relayed', relayed?.sdp?.sdp === 'v=0 fake');
  sa.ws.send(JSON.stringify({ type: 'call', action: 'end', callId: 'testgood001', to: String(b.data.user.id) }));
  const ended = await waitFor(sb, e => e.type === 'call' && e.action === 'end');
  ok('hanging up reaches the other side', !!ended);
  sa.ws.send(JSON.stringify({ type: 'call', action: 'signal', callId: 'testgood001', to: String(b.data.user.id), sdp: { type: 'offer', sdp: 'x' } }));
  const gone = await waitFor(sa, e => e.type === 'call' && e.action === 'end' && e.reason === 'gone');
  ok('a finished call accepts no more signalling', !!gone);
  for (const sock of [sa, sb, sc]) sock.ws.close();

  console.log('\n── a real call between two browsers ──');
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-dev-shm-usage',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required'],
  });
  const errors = { a: [], b: [] };
  const signIn = async (page, username, who) => {
    page.on('pageerror', e => errors[who].push(String(e)));
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.click('#tabLogin');
    await page.fill('#authUsername', username);
    await page.fill('#authPassword', 'testpass123');
    await page.click('#authSubmit');
    await page.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
    await sleep(1600);
  };
  const ctxA = await browser.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true, permissions: ['microphone'] });
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] });
  const pa = await ctxA.newPage();
  const pb = await ctxB.newPage();
  await signIn(pa, A, 'a');
  await signIn(pb, B, 'b');

  await pa.evaluate(c => { location.hash = '#/r/' + c; }, code);
  await pa.waitForSelector('#viewChat:not(.hidden)', { timeout: 20000 });
  await sleep(1200);
  ok('the chat has a call button', await pa.locator('#btnCall').isVisible());
  await pa.tap('#btnCall');
  await pa.waitForSelector('#callDock', { timeout: 15000 });
  ok('the caller sees the call bar', await pa.locator('#callDock').isVisible());
  ok('it says who is being called', (await pa.locator('.call-name').innerText()) === 'Bo');

  await pb.waitForSelector('#callRing', { timeout: 15000 });
  ok('the friend gets a ringing card', await pb.locator('#callRing').isVisible());
  ok('it names the caller', (await pb.locator('.ring-text strong').innerText()) === 'Ada');
  ok('there is an Answer button', await pb.locator('.ring-accept').isVisible());
  ok('and a Decline button', await pb.locator('.ring-decline').isVisible());
  await pb.click('.ring-accept');

  await pa.waitForSelector('#callDock.live', { timeout: 25000 });
  await pb.waitForSelector('#callDock.live', { timeout: 25000 });
  ok('the call connects on the phone', true);
  ok('the call connects on the computer', true);
  await sleep(1400);
  const clock = await pa.locator('.call-status').innerText();
  ok('a call timer runs', /\d\d:\d\d/.test(clock), clock);
  ok('the ringing card is gone', await pb.locator('#callRing').count() === 0);
  ok('the page knows a call is live', await pa.evaluate(() => document.body.classList.contains('in-call')));

  console.log('\n── mute, deafen and the other side ──');
  await pa.locator('.call-btn').first().tap();
  await sleep(700);
  ok('the mic button shows muted', await pa.locator('.call-btn.off').count() > 0);
  await pb.waitForSelector('#callDock.peer-muted', { timeout: 8000 });
  ok('the friend can see you muted', true);
  await pa.locator('.call-btn').first().tap();
  await sleep(700);
  ok('unmuting clears it', await pa.locator('.call-btn.off').count() === 0);

  console.log('\n── screen sharing ──');
  const shareBtn = pb.locator('.call-btn').nth(2);
  ok('the computer offers screen share', await shareBtn.isVisible());
  await shareBtn.click();
  const shared = await pb.waitForSelector('#callStage', { timeout: 12000 }).then(() => true).catch(() => false);
  ok('sharing opens a stage', shared);
  if (shared) {
    ok('it says you are sharing', /sharing your screen/i.test(await pb.locator('.stage-label').innerText()));
    ok('there is a Stop sharing button', await pb.locator('.stage-stop').isVisible());
    const remote = await pa.waitForSelector('#callStage', { timeout: 15000 }).then(() => true).catch(() => false);
    ok('the phone sees the shared screen', remote);
    if (remote) {
      const label = await pa.locator('.stage-label').innerText();
      ok('it names who is sharing', /Bo is sharing/.test(label), label);
      // Frames take a moment to decode; give the stream a few seconds.
      let size = { w: 0, h: 0 };
      for (let i = 0; i < 20; i++) {
        size = await pa.locator('#callStage video').evaluate(v => ({ w: v.videoWidth, h: v.videoHeight }));
        if (size.w > 0) break;
        await sleep(500);
      }
      const liveTrack = await pa.locator('#callStage video').evaluate(v => {
        const t = v.srcObject?.getVideoTracks?.()[0];
        return t ? t.readyState === 'live' && !t.muted : false;
      });
      ok('actual video frames arrive', size.w > 0 && size.h > 0, JSON.stringify(size));
      ok('the video track is live', liveTrack);
    }
    await pb.click('.stage-stop');
    await sleep(1200);
    ok('stopping closes the stage', await pb.locator('#callStage').count() === 0);
    await sleep(800);
    ok('and it disappears for the friend', await pa.locator('#callStage').count() === 0);
  }

  console.log('\n── the socket rotates, the call survives ──');
  // Netlify closes WebSockets after about half an hour. The media is
  // peer-to-peer, so a reconnect must not end the call.
  await pa.evaluate(async () => { (await import('/js/core.js')).S.inbox.close(); });
  await sleep(11000);
  ok('the call is still up on the phone', await pa.locator('#callDock.live').count() === 1);
  ok('and on the computer', await pb.locator('#callDock.live').count() === 1);
  const stillTicking = await pa.locator('.call-status').innerText();
  ok('the timer kept running', /\d\d:\d\d/.test(stillTicking), stillTicking);
  ok('the socket came back', await pa.evaluate(async () => (await import('/js/core.js')).S.inbox?.readyState === 1));

  console.log('\n── keyboard, the computer way ──');
  await pb.keyboard.press('Alt+m');
  await sleep(600);
  ok('Alt+M mutes', await pb.locator('.call-btn.off').count() > 0);
  await pb.keyboard.press('Alt+m');
  await sleep(400);
  ok('Alt+M unmutes', await pb.locator('.call-btn.off').count() === 0);
  await pb.keyboard.press('Alt+q');
  await sleep(1500);
  ok('Alt+Q leaves the call', await pb.locator('#callDock').count() === 0);
  await sleep(1200);
  ok('the phone is told the call ended', await pa.locator('#callDock').count() === 0);
  ok('the call bar padding is released', await pa.evaluate(() => !document.body.classList.contains('in-call')));

  console.log('\n── declining ──');
  await pa.tap('#btnCall');
  await pb.waitForSelector('#callRing', { timeout: 15000 });
  await pb.click('.ring-decline');
  await sleep(1500);
  ok('declining closes the caller bar', await pa.locator('#callDock').count() === 0);
  ok('declining closes the ringing card', await pb.locator('#callRing').count() === 0);
  const toastText = await pa.locator('#toasts').innerText();
  ok('the caller is told it was declined', /declined/i.test(toastText), toastText);

  console.log('\n── calling from the friends list ──');
  await pb.click('#railFriends');
  await pb.waitForSelector('.friend-row', { timeout: 15000 });
  await pb.locator('.ftab', { hasText: 'All' }).click();
  await sleep(700);
  const callBtn = pb.locator('.friend-row .round-btn.call').first();
  ok('every friend has a call button', await callBtn.isVisible());
  await callBtn.click();
  await pa.waitForSelector('#callRing', { timeout: 15000 });
  ok('it rings the friend', true);
  await pa.tap('.ring-decline');
  await sleep(1000);

  console.log('\n── the computer keeps every feature ──');
  await pb.click('#railSettings');
  await pb.waitForSelector('.settings-layout');
  await pb.locator('.sn-item', { hasText: 'Desktop app' }).click();
  await sleep(500);
  const deskPane = await pb.locator('.settings-pane').innerText();
  ok('there is a Desktop app pane', /QUASAR on your computer/.test(deskPane));
  ok('it offers an install button', await pb.locator('.settings-pane button', { hasText: 'Install QUASAR' }).isVisible());
  ok('it explains screen sharing', /Screen sharing/.test(deskPane));
  await pb.locator('.sn-item', { hasText: 'Keybinds' }).click();
  await sleep(400);
  const keys = await pb.locator('.settings-pane').innerText();
  ok('call shortcuts are documented', /Alt \+ M/.test(keys) && /Alt \+ S/.test(keys));
  ok('conversation walking is documented', /Alt \+ \u2191/.test(keys));
  await pb.keyboard.press('Escape');
  await sleep(400);
  ok('no sideways scrolling on the computer', await pb.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  ok('no page errors on the phone', errors.a.length === 0, errors.a.slice(0, 2).join(' | '));
  ok('no page errors on the computer', errors.b.length === 0, errors.b.slice(0, 2).join(' | '));

  await browser.close();
  await api.dispose();
  console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
  if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();
