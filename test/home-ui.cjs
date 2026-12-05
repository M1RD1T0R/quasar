/**
 * The Messages home screen: friends strip, conversation list, add-friend and
 * new-message buttons, pending-request banner — on desktop and on a phone.
 *
 *   npm run test:home-ui     (dev server on :3000, fresh database)
 */
const { chromium, request } = require('playwright');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const api = await request.newContext();
  const j = async (path, { method = 'GET', token, body } = {}) => {
    const h = {};
    if (token) h.Authorization = 'Bearer ' + token;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await api.fetch(BASE + path, { method, headers: h, data: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: r.status(), data: await r.json().catch(() => null) };
  };
  const mkUser = async (username, displayName) => {
    const r = await j('/api/auth/signup', { method: 'POST', body: { username, password: 'testpass123', displayName } });
    return r.data;
  };

  const suffix = Date.now().toString(36);
  const meName = 'home' + suffix;
  const me = await mkUser(meName, 'Home Tester');
  const staff = await mkUser('realghxzt', 'Real Ghxzt');
  const pal = await mkUser('pal' + suffix, 'A Pal');
  ok('accounts created', !!(me.token && staff.token && pal.token));
  await j('/api/friends/request', { method: 'POST', token: me.token, body: { username: 'realghxzt' } });
  await j('/api/friends/accept', { method: 'POST', token: staff.token, body: { username: meName } });
  const group = await j('/api/rooms', { method: 'POST', token: me.token, body: { name: 'Space Lounge', kind: 'group' } });
  await j(`/api/rooms/${group.data.code}/messages`, { method: 'POST', token: me.token, body: { body: 'hello from the group' } });
  // A second account sends a friend request that stays pending.
  await j('/api/friends/request', { method: 'POST', token: pal.token, body: { username: meName } });

  const signIn = async (p, username) => {
    await p.goto(BASE, { waitUntil: 'networkidle' });
    await p.click('#tabLogin');
    await p.fill('#authUsername', username);
    await p.fill('#authPassword', 'testpass123');
    await p.click('#authSubmit');
    await p.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
    await sleep(1200);
    // New accounts get the notifications offer; these tests are about other things.
    await sleep(1300);
    const nn46 = p.locator('.modal button', { hasText: 'Not now' }).first();
    if (await nn46.count()) { await nn46.click().catch(() => {}); await sleep(400); }
    await p.click('#railHome');
    await sleep(700);
  };

  console.log('\n── desktop ──');
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  await signIn(p, meName);

  ok('home view shown', await p.locator('#viewEmpty').isVisible());
  ok('header says Messages', (await p.locator('#viewEmpty h2').first().innerText()) === 'Messages');
  ok('Add friend button in the header', await p.locator('#homeAddFriend').isVisible());
  ok('new-message button in the header', await p.locator('#homeNew').isVisible());

  console.log('\n── friends on the home screen ──');
  await p.waitForSelector('.home-friend');
  const tiles = await p.locator('.home-friend').count();
  ok('friend tiles rendered', tiles >= 2, String(tiles));
  const stripText = await p.locator('.home-friends').innerText();
  ok('the friend is listed by name', /Real Ghxzt/.test(stripText), stripText);
  ok('an All friends tile is there', /All friends/.test(stripText));
  ok('online count in the heading', /friends — \d+ online/i.test(await p.locator('.home-section').first().innerText()));
  const badgeBg = await p.locator('.home-friends .staff-tag').first().evaluate(n => getComputedStyle(n).backgroundImage);
  ok('staff badge is red in the strip', /224, 27, 60|255, 95, 109/.test(badgeBg), badgeBg);

  console.log('\n── pending requests ──');
  ok('request banner shown', await p.locator('.home-banner').isVisible());
  ok('banner counts the request', /1 friend request/.test(await p.locator('.home-banner').innerText()));
  await p.locator('.home-banner').click();
  await p.waitForSelector('#viewFriends:not(.hidden)');
  ok('banner opens the friends view', true);
  ok('on the Pending tab', await p.locator('.ftab[data-tab=pending].active').count() === 1);
  await p.click('#railHome');
  await sleep(600);

  console.log('\n── conversations ──');
  ok('welcome card hidden when there is content', await p.locator('#homeWelcome').isHidden());
  const rows = await p.locator('.home-row').count();
  ok('conversation rows rendered', rows >= 1, String(rows));
  const rowText = await p.locator('.home-row').first().innerText();
  ok('row shows the name', /Space Lounge/.test(rowText), rowText);
  ok('row shows the last message', /hello from the group/.test(rowText), rowText);
  ok('row marks it as a group', /group/i.test(rowText), rowText);
  ok('row shows a time', /\d/.test(await p.locator('.home-row .hr-time').first().innerText()));

  console.log('\n── opening things ──');
  await p.locator('.home-row').first().click();
  await p.waitForSelector('#viewChat:not(.hidden)', { timeout: 15000 });
  ok('a row opens the conversation', true);
  await p.click('#railHome');
  await sleep(600);
  await p.locator('.home-friend').first().click();
  await p.waitForSelector('#viewChat:not(.hidden)', { timeout: 15000 });
  ok('a friend tile opens a private message', true);
  await p.click('#railHome');
  await sleep(600);
  await p.locator('.home-friend-all').click();
  await p.waitForSelector('#viewFriends:not(.hidden)');
  ok('All friends opens the friends list', true);
  await p.click('#railHome');
  await sleep(600);
  await p.locator('#homeAddFriend').click();
  await p.waitForSelector('.add-friend-box');
  ok('Add friend opens the add form', true);
  await p.click('#railHome');
  await sleep(600);
  await p.locator('#homeNew').click();
  await p.waitForSelector('#ctxMenu:not(.hidden)');
  const menu = await p.locator('#ctxMenu').innerText();
  ok('the + menu offers a new message', /New message/.test(menu), menu);
  ok('the + menu offers a group', /Create a group/.test(menu), menu);
  ok('the + menu offers a code', /Join with a code/.test(menu), menu);
  await p.keyboard.press('Escape');
  await sleep(300);

  console.log('\n── a brand-new account ──');
  const fresh = await mkUser('fresh' + suffix, 'Fresh');
  const fctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const f = await fctx.newPage();
  await signIn(f, 'fresh' + suffix);
  ok('welcome card shown when empty', await f.locator('#homeWelcome').isVisible());
  ok('no conversation rows', await f.locator('.home-row').count() === 0);
  ok('still offers Add friend', await f.locator('#homeAddFriend').isVisible());
  ok('friends heading still there', /friends/i.test(await f.locator('.home-section').first().innerText()));
  ok('explains what to do', /Add friend/.test(await f.locator('.home-note').innerText()));
  await fctx.close();

  console.log('\n── on a phone ──');
  const mctx = await b.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const m = await mctx.newPage();
  const mErrors = [];
  m.on('pageerror', e => mErrors.push(String(e)));
  await m.goto(BASE, { waitUntil: 'networkidle' });
  await m.click('#tabLogin');
  await m.fill('#authUsername', meName);
  await m.fill('#authPassword', 'testpass123');
  await m.click('#authSubmit');
  await m.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
  await sleep(1200);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const nn147 = m.locator('.modal button', { hasText: 'Not now' }).first();
  if (await nn147.count()) { await nn147.click().catch(() => {}); await sleep(400); }
  await m.tap('#railHome');
  await sleep(800);

  ok('home fits the phone', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  const head = await m.locator('.home-head').boundingBox();
  ok('header fits', head && head.x >= 0 && head.x + head.width <= 393, JSON.stringify(head));
  ok('Add friend reachable on a phone', await m.locator('#homeAddFriend').isVisible());
  const addBox = await m.locator('#homeAddFriend').boundingBox();
  ok('Add friend is finger-sized', addBox && addBox.height >= 34, JSON.stringify(addBox));
  const rowBox = await m.locator('.home-row').first().boundingBox();
  ok('conversation row is finger-sized', rowBox && rowBox.height >= 44, JSON.stringify(rowBox));
  const tileBox = await m.locator('.home-friend').first().boundingBox();
  ok('friend tile is finger-sized', tileBox && tileBox.height >= 60 && tileBox.width >= 60, JSON.stringify(tileBox));
  ok('friends strip does not overflow the page', await m.evaluate(() => {
    const s = document.querySelector('.home-friends');
    return s.getBoundingClientRect().right <= window.innerWidth + 1;
  }));
  await m.locator('.home-row').first().tap();
  await m.waitForSelector('#viewChat:not(.hidden)', { timeout: 15000 });
  ok('tapping a row opens the chat on a phone', true);
  await m.tap('#railHome');
  await sleep(700);
  await m.locator('.home-friend').first().tap();
  await m.waitForSelector('#viewChat:not(.hidden)', { timeout: 15000 });
  ok('tapping a friend opens the DM on a phone', true);
  ok('no page errors on the phone', mErrors.length === 0, mErrors.slice(0, 2).join(' | '));
  await mctx.close();

  console.log('\n── console ──');
  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  await b.close();
  await api.dispose();
  console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
  if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();
