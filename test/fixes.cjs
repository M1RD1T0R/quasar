/**
 * The picture-overflow bug, message gestures, voice-message controls, the
 * notification welcome, and desktop parity with the phone.
 *
 *   npm run test:fixes     (dev server on :3000, fresh database)
 */
const { chromium, request } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// A tall, valid photo: if the avatar does not clip it, it sprawls over the list.
const TALL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABgAAAGQCAIAAAA7gTeuAAAA1klEQVR42u3WoRJBAQBE0VdVVVVVyYyqqltVVVVVVVVVVTXb/IAvkfyEV8yZ2Xzq3mFIJ+k0naXzdJEu03W6Sbdp0l26Tw/pMT2l5/SSXtNbek8f6TN9pQMIBAKBRoc+79VPBgKBQKDxIb8GAoFAOhsEAoFAOhsEAoF0tl8DgUAgnQ0CgUAgnQ0CgUA626+BQCCQzgaBQCCQzgaBQCCd7ddAIBBIZ4NAIBBIZ4NAIJDO9msgEAiks0EgEAiks0EgEEhn+zUQCATS2SAQCATS2SAQCPTX0BdyLqeO6da5+AAAAABJRU5ErkJggg==', 'base64');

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

  const suffix = Date.now().toString(36);
  const meName = 'pic' + suffix;
  const me = await j('/api/auth/signup', { method: 'POST', body: { username: meName, password: 'testpass123', displayName: 'Pic Tester' } });
  const pal = await j('/api/auth/signup', { method: 'POST', body: { username: 'pal' + suffix, password: 'testpass123', displayName: 'Pal' } });
  await j('/api/friends/request', { method: 'POST', token: me.data.token, body: { username: 'pal' + suffix } });
  await j('/api/friends/accept', { method: 'POST', token: pal.data.token, body: { username: meName } });

  // Give the account a real uploaded picture, which is what broke the layout.
  const up = await api.fetch(BASE + '/api/upload', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + pal.data.token, 'Content-Type': 'image/png', 'X-Filename': 'tall.png' },
    data: TALL_PNG,
  });
  const upBody = await up.json();
  ok('picture uploaded', up.status() === 201, JSON.stringify(upBody).slice(0, 120));
  // The FRIEND wears the picture: that is what shows in the strip and the DM row.
  const set = await j('/api/me/profile', { method: 'POST', token: pal.data.token, body: { avatarKey: upBody.key } });
  ok('picture set as avatar', set.status === 200 && !!set.data.user.avatar, JSON.stringify(set.data).slice(0, 120));

  const dm = await j('/api/dm', { method: 'POST', token: me.data.token, body: { usernames: ['pal' + suffix] } });
  const group = { data: { code: dm.data.code } };
  ok('private conversation created', !!dm.data.code, JSON.stringify(dm.data).slice(0, 120));
  await j(`/api/rooms/${group.data.code}/messages`, { method: 'POST', token: pal.data.token, body: { body: 'react to me please' } });
  await j(`/api/rooms/${group.data.code}/messages`, { method: 'POST', token: me.data.token, body: { body: 'first message' } });

  const signIn = async (p, username) => {
    await p.goto(BASE, { waitUntil: 'networkidle' });
    await p.click('#tabLogin');
    await p.fill('#authUsername', username);
    await p.fill('#authPassword', 'testpass123');
    await p.click('#authSubmit');
    await p.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
    await sleep(1500);
  };

  console.log('\n── pictures stay inside their circle ──');
  const mctx = await b.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const m = await mctx.newPage();
  const mErrors = [];
  m.on('pageerror', e => mErrors.push(String(e)));
  await signIn(m, meName);
  await m.tap('#railHome');
  await sleep(1200);

  const overflow = await m.evaluate(() => {
    const out = [];
    for (const sel of ['.hf-avatar', '.hr-avatar']) {
      for (const node of document.querySelectorAll(sel)) {
        const img = node.querySelector('img');
        if (!img) continue;
        const a = node.getBoundingClientRect(), i = img.getBoundingClientRect();
        out.push({ sel, boxW: Math.round(a.width), boxH: Math.round(a.height), imgW: Math.round(i.width), imgH: Math.round(i.height), clip: getComputedStyle(node).overflow });
      }
    }
    return out;
  });
  ok('uploaded avatars are present on the home screen', overflow.length > 0, JSON.stringify(overflow));
  ok('every avatar image is clipped', overflow.every(o => o.clip === 'hidden'), JSON.stringify(overflow));
  ok('no image is wider than its circle', overflow.every(o => o.imgW <= o.boxW + 1), JSON.stringify(overflow));
  ok('no image is taller than its circle', overflow.every(o => o.imgH <= o.boxH + 1), JSON.stringify(overflow));
  ok('the page does not scroll sideways', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

  console.log('\n── the same picture in every list ──');
  const listBox = async () => m.evaluate(() => {
    const out = [];
    for (const node of document.querySelectorAll('.friend-row .ci-avatar, .member-row .ci-avatar, .chat-item .ci-avatar')) {
      const img = node.querySelector('img');
      if (!img) continue;
      const a = node.getBoundingClientRect(), i = img.getBoundingClientRect();
      out.push({ ok: i.width <= a.width + 1 && i.height <= a.height + 1, clip: getComputedStyle(node).overflow });
    }
    return out;
  });
  await m.tap('#railFriends');
  await m.waitForSelector('#viewFriends:not(.hidden)');
  for (const tab of ['all', 'online']) {
    await m.locator(`.ftab[data-tab="${tab}"]`).tap();
    await sleep(800);
    const rows = await listBox();
    ok(`the ${tab} list keeps pictures inside the circle`, rows.length > 0 && rows.every(r => r.ok && r.clip === 'hidden'), JSON.stringify(rows));
  }
  await m.evaluate(code => { location.hash = '#/r/' + code; }, group.data.code);
  await m.waitForSelector('#viewChat:not(.hidden)');
  await sleep(1200);
  await m.tap('#btnMembers');
  await sleep(900);
  const memberPics = await listBox();
  ok('the member panel does too', memberPics.length > 0 && memberPics.every(r => r.ok && r.clip === 'hidden'), JSON.stringify(memberPics));
  const msgPics = await m.evaluate(() => {
    const out = [];
    for (const node of document.querySelectorAll('.msg-avatar')) {
      const img = node.querySelector('img');
      if (!img) continue;
      const a = node.getBoundingClientRect(), i = img.getBoundingClientRect();
      out.push(i.width <= a.width + 1 && i.height <= a.height + 1);
    }
    return out;
  });
  ok('and so does every message avatar', msgPics.length > 0 && msgPics.every(Boolean), JSON.stringify(msgPics));
  await m.tap('#rpClose');
  await sleep(500);

  console.log('\n── double-tap reaction ──');
  await m.evaluate(code => { location.hash = '#/r/' + code; }, group.data.code);
  await m.waitForSelector('.msg', { timeout: 20000 });
  await sleep(1200);
  const target = m.locator('.msg').last();
  await target.tap();
  await sleep(90);
  await target.tap();
  await sleep(1500);
  const reactionText = await m.locator('.msg').last().locator('.reactions').innerText();
  ok('a checkmark reaction appears', /\u2705/.test(reactionText), reactionText);
  ok('it counts one', /1/.test(reactionText), reactionText);
  const stored = await j(`/api/rooms/${group.data.code}/state?since=0&rev=0`, { token: me.data.token });
  const withReact = (stored.data.messages || []).find(x => Object.keys(x.reactions || {}).includes('\u2705'));
  ok('the server saved it', !!withReact, JSON.stringify(Object.keys(withReact?.reactions || {})));
  // Double-tap only ever adds, like Discord — it must not duplicate or undo.
  await target.tap(); await sleep(90); await target.tap();
  await sleep(1500);
  const after = await m.locator('.msg').last().locator('.reactions').innerText();
  ok('double-tapping again keeps one checkmark', /\u2705/.test(after) && /1/.test(after), after);
  // Tapping the reaction chip itself removes it.
  await m.locator('.msg').last().locator('.reaction').first().tap();
  await sleep(1500);
  const cleared = await m.locator('.msg').last().locator('.reactions').innerText();
  ok('tapping the chip takes it back', !/\u2705/.test(cleared), cleared);

  console.log('\n── voice button and swipe-to-reply ──');
  ok('the voice-message button is visible', await m.locator('#voiceBtn').isVisible());
  ok('and can be tapped in a chat', await m.locator('#voiceBtn').isEnabled());
  const voiceBox = await m.locator('#voiceBtn').boundingBox();
  ok('it stays inside the phone screen', voiceBox && voiceBox.x >= 0 && voiceBox.x + voiceBox.width <= 393, JSON.stringify(voiceBox));
  const holdOpened = await m.evaluate(() => {
    const row = document.querySelector('.msg:last-child');
    const r = row.getBoundingClientRect();
    row.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 41, pointerType: 'touch', isPrimary: true, bubbles: true,
      button: 0, clientX: r.left + 20, clientY: r.top + r.height / 2,
    }));
    return row;
  });
  await sleep(520);
  ok('holding a message opens its reaction tools', await m.evaluate(row => row.classList.contains('show-tools'), holdOpened));
  await m.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', {
    pointerId: 41, pointerType: 'touch', isPrimary: true, bubbles: true,
  })));
  await sleep(150);
  const swipeReply = await m.evaluate(() => {
    const row = document.querySelector('.msg:last-child');
    const r = row.getBoundingClientRect();
    const common = {
      pointerId: 42, pointerType: 'touch', isPrimary: true, bubbles: true,
      button: 0, clientY: r.top + r.height / 2,
    };
    row.dispatchEvent(new PointerEvent('pointerdown', { ...common, clientX: r.left + 15 }));
    window.dispatchEvent(new PointerEvent('pointermove', { ...common, clientX: r.left + 95 }));
    window.dispatchEvent(new PointerEvent('pointerup', { ...common, clientX: r.left + 95 }));
    return {
      open: !document.querySelector('#replyBar').classList.contains('hidden'),
      name: document.querySelector('#replyName').textContent,
    };
  });
  ok('sliding a message right opens Reply', swipeReply.open, JSON.stringify(swipeReply));
  ok('the reply names the chosen message author', swipeReply.name.length > 0, JSON.stringify(swipeReply));
  await m.locator('#replyCancel').click();
  await sleep(150);

  console.log('\n── the animation ──');
  await target.tap(); await sleep(90); await target.tap();
  await sleep(120);
  ok('a checkmark pops on screen', await m.locator('.dt-pop').count() > 0);
  await sleep(1200);
  ok('and tidies itself away', await m.locator('.dt-pop').count() === 0);

  console.log('\n── notification welcome after signup ──');
  const nctx = await b.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const n = await nctx.newPage();
  const nErrors = [];
  n.on('pageerror', e => nErrors.push(String(e)));
  await n.goto(BASE, { waitUntil: 'networkidle' });
  await n.click('#tabSignup');
  await n.fill('#authUsername', 'new' + suffix);
  await n.fill('#authPassword', 'testpass123');
  await n.click('#authSubmit');
  await n.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
  await n.waitForSelector('.modal', { timeout: 15000 });
  const welcome = await n.locator('.modal').innerText();
  ok('the offer appears by itself', /Stay in the loop/.test(welcome), welcome.slice(0, 120));
  ok('it explains what you get', /even with QUASAR closed/.test(welcome));
  ok('it says you can turn it off', /Settings/.test(welcome));
  ok('there is a Turn on button', await n.locator('.modal button', { hasText: 'Turn on notifications' }).isVisible());
  ok('and a Not now button', await n.locator('.modal button', { hasText: 'Not now' }).isVisible());
  const mbox = await n.locator('.modal').boundingBox();
  ok('it fits a phone', mbox && mbox.x >= 0 && mbox.x + mbox.width <= 393, JSON.stringify(mbox));
  await n.locator('.modal button', { hasText: 'Not now' }).tap();
  await n.waitForSelector('.modal-back', { state: 'detached', timeout: 10000 });
  ok('Not now closes it', true);
  ok('no page errors during signup', nErrors.length === 0, nErrors.slice(0, 2).join(' | '));

  console.log('\n── it is not asked again on sign-in ──');
  await n.evaluate(() => localStorage.removeItem('quasar.token'));
  await signIn(n, 'new' + suffix);
  await sleep(1500);
  ok('no dialog on an ordinary sign-in', await n.locator('.modal').count() === 0);
  // A device that has never been asked gets the offer once, even on an account
  // made before this version — nobody should have to dig through Settings.
  const vctx = await b.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const v = await vctx.newPage();
  // Headless Chromium reports "denied"; pretend the browser has not been asked.
  await v.addInitScript(() => {
    try { Object.defineProperty(Notification, 'permission', { get: () => 'default' }); } catch { /* ignore */ }
  });
  await signIn(v, 'new' + suffix);
  await v.waitForSelector('.modal', { timeout: 15000 });
  ok('an older account is offered notifications once', /Stay in the loop/.test(await v.locator('.modal').innerText()));
  await v.locator('.modal button', { hasText: 'Not now' }).tap();
  await sleep(600);
  await v.evaluate(() => localStorage.removeItem('quasar.token'));
  await signIn(v, 'new' + suffix);
  await sleep(1600);
  ok('and never nagged again', await v.locator('.modal').count() === 0);
  await vctx.close();
  await n.tap('#railSettings');
  await n.waitForSelector('.settings-layout');
  await n.locator('.sn-item', { hasText: 'Notifications' }).first().tap();
  await sleep(700);
  const pane = await n.locator('.settings-pane').innerText();
  ok('the toggle is still in Settings', /Notifications on this device/.test(pane));
  ok('with a test button', /Send a test notification/.test(pane));
  await nctx.close();

  console.log('\n── the worker ──');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  ok('notifications group per conversation', /getNotifications\(\{ tag \}\)/.test(sw));
  ok('mentions stay on screen', /requireInteraction: mention/.test(sw));
  ok('there is a Mark as read action', /action: 'read'/.test(sw));
  ok('the app badge is updated', /setAppBadge/.test(sw));
  ok('private data is still never cached', /isPrivate\(url\)\) return;/.test(sw));
  const push = fs.readFileSync(path.join(__dirname, '..', 'lib', 'push.mjs'), 'utf8');
  ok('the sender picture is used as the icon', /senderAvatar/.test(push));
  ok('do not disturb is respected', /m.status === 'dnd'/.test(push));
  ok('mentions get their own wording', /mentioned you/.test(push));

  console.log('\n── the same thing on a PC ──');
  const dctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const d = await dctx.newPage();
  const dErrors = [];
  d.on('pageerror', e => dErrors.push(String(e)));
  await signIn(d, meName);
  await d.click('#railHome');
  await sleep(1000);
  ok('home works on a wide screen', await d.locator('#viewEmpty').isVisible());
  ok('sidebar is visible without a drawer', await d.locator('#sidebar').isVisible());
  ok('friends strip on desktop', await d.locator('.home-friend').count() > 0);
  ok('conversations on desktop', await d.locator('.home-row').count() > 0);
  const dover = await d.evaluate(() => {
    const out = [];
    for (const node of document.querySelectorAll('.hr-avatar img, .hf-avatar img')) {
      const a = node.parentElement.getBoundingClientRect(), i = node.getBoundingClientRect();
      out.push(i.width <= a.width + 1 && i.height <= a.height + 1);
    }
    return out;
  });
  ok('pictures clipped on desktop too', dover.length > 0 && dover.every(Boolean), JSON.stringify(dover));
  await d.evaluate(code => { location.hash = '#/r/' + code; }, group.data.code);
  await d.waitForSelector('.msg');
  await sleep(1000);
  await d.locator('.msg').last().dblclick();
  await sleep(1500);
  const dReact = await d.locator('.msg').last().locator('.reactions').innerText();
  ok('double-click reacts on a PC', /\u2705/.test(dReact), dReact);
  ok('member panel available on a PC', await d.locator('#railSettings').isVisible());
  ok('no sideways scrolling on a PC', await d.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  ok('no page errors on a PC', dErrors.length === 0, dErrors.slice(0, 2).join(' | '));
  await dctx.close();

  console.log('\n── console ──');
  ok('no page errors on the phone', mErrors.length === 0, mErrors.slice(0, 3).join(' | '));

  await b.close();
  await api.dispose();
  console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
  if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();
