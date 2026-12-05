/**
 * The computer version: every phone feature, at desktop size, plus the things a
 * keyboard and a big screen make possible.
 *
 *   npm run test:desktop     (dev server on :3000, fresh database)
 */
const { chromium, request } = require('playwright');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFUlEQVR42mP8//8/AwMDAwMjiAcASbUD/UFRuMsAAAAASUVORK5CYII=', 'base64');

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
  const s = Date.now().toString(36);
  const meName = 'pc' + s, palName = 'pal' + s, thirdName = 'ask' + s;
  const me = (await j('/api/auth/signup', { method: 'POST', body: { username: meName, password: 'testpass123', displayName: 'PC Tester' } })).data;
  const pal = (await j('/api/auth/signup', { method: 'POST', body: { username: palName, password: 'testpass123', displayName: 'Desk Pal' } })).data;
  const third = (await j('/api/auth/signup', { method: 'POST', body: { username: thirdName, password: 'testpass123', displayName: 'Asker' } })).data;
  await j('/api/friends/request', { method: 'POST', token: me.token, body: { username: palName } });
  await j('/api/friends/accept', { method: 'POST', token: pal.token, body: { username: meName } });
  await j('/api/friends/request', { method: 'POST', token: third.token, body: { username: meName } });
  const group = (await j('/api/rooms', { method: 'POST', token: me.token, body: { name: 'Desktop Lounge', kind: 'group' } })).data;
  await j(`/api/rooms/${group.code}/join`, { method: 'POST', token: pal.token, body: { code: group.code } }).catch(() => {});
  await j(`/api/rooms/${group.code}/messages`, { method: 'POST', token: me.token, body: { body: 'hello from the computer' } });
  const dm = (await j('/api/dm', { method: 'POST', token: me.token, body: { usernames: [palName] } })).data;
  await j(`/api/rooms/${dm.code}/messages`, { method: 'POST', token: pal.token, body: { body: 'ping from the phone' } });

  const signIn = async (p, username) => {
    await p.goto(BASE, { waitUntil: 'networkidle' });
    await p.click('#tabLogin');
    await p.fill('#authUsername', username);
    await p.fill('#authPassword', 'testpass123');
    await p.click('#authSubmit');
    await p.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
    await sleep(1600);
    await p.click('#railHome');
    await sleep(800);
  };

  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  await signIn(p, meName);

  console.log('\n── the desktop shell ──');
  const cols = await p.evaluate(() => getComputedStyle(document.querySelector('.app')).gridTemplateColumns);
  ok('rail, list and chat sit side by side', cols.split(' ').length === 3, cols);
  ok('the conversation list is not a drawer', await p.evaluate(() => getComputedStyle(document.querySelector('#sidebar')).position === 'static'));
  ok('no hamburger on a wide screen', await p.locator('#emptyMenu').isHidden());
  ok('home is the landing screen', await p.locator('#viewEmpty').isVisible());
  ok('friends strip is there', await p.locator('.home-friend').count() > 0);
  ok('conversation list is there', await p.locator('.home-row').count() >= 2);
  ok('add friend is reachable', await p.locator('#homeAddFriend').isVisible());

  console.log('\n── keyboard first ──');
  await p.keyboard.press('Control+k');
  await p.waitForSelector('#quickSwitcher:not(.hidden)', { timeout: 8000 });
  ok('Ctrl+K opens the switcher', true);
  await p.keyboard.type('Desk');
  await sleep(600);
  ok('it filters as you type', await p.locator('.qs-item').count() > 0);
  await p.keyboard.press('Escape');
  await sleep(400);
  ok('Escape closes it', await p.locator('#quickSwitcher').evaluate(n => n.classList.contains('hidden')));
  await p.keyboard.press('Alt+ArrowDown');
  await sleep(1500);
  ok('Alt+↓ opens a conversation', await p.locator('#viewChat').isVisible());
  const firstCode = await p.evaluate(() => location.hash);
  await p.keyboard.press('Alt+ArrowDown');
  await sleep(1500);
  ok('Alt+↓ walks to the next one', (await p.evaluate(() => location.hash)) !== firstCode);
  await p.keyboard.press('Alt+ArrowUp');
  await sleep(1500);
  ok('Alt+↑ walks back', (await p.evaluate(() => location.hash)) === firstCode);

  console.log('\n── messaging with a keyboard ──');
  await p.evaluate(c => { location.hash = '#/r/' + c; }, group.code);
  await p.waitForSelector('#viewChat:not(.hidden)');
  await sleep(1200);
  await p.click('#input');
  await p.keyboard.type('typed on a keyboard');
  await p.keyboard.press('Enter');
  await sleep(1400);
  ok('Enter sends the message', /typed on a keyboard/.test(await p.locator('#messages').innerText()));
  await p.keyboard.type('line one');
  await p.keyboard.press('Shift+Enter');
  await p.keyboard.type('line two');
  ok('Shift+Enter makes a new line', (await p.locator('#input').inputValue()).includes('\n'));
  await p.fill('#input', '');
  await p.locator('.msg').last().dblclick();
  await sleep(1400);
  ok('double-click reacts with a checkmark', /\u2705/.test(await p.locator('.msg').last().locator('.reactions').innerText()));
  await p.locator('.msg').last().click({ button: 'right' });
  await p.waitForSelector('#ctxMenu:not(.hidden)');
  const menu = await p.locator('#ctxMenu').innerText();
  ok('right-click opens message actions', /Reply/.test(menu) && /Add reaction/.test(menu), menu.slice(0, 80));
  await p.keyboard.press('Escape');
  await p.locator('.msg').last().hover();
  await sleep(400);
  const toolsOpacity = await p.locator('.msg').last().locator('.msg-tools').evaluate(n => getComputedStyle(n).opacity);
  ok('hovering reveals the message tools', Number(toolsOpacity) > 0.5, toolsOpacity);

  console.log('\n── panels beside the chat, not over it ──');
  // On a wide screen the member list is already open beside the messages.
  await p.waitForSelector('#rightPanel:not(.hidden)', { timeout: 10000 });
  ok('the member list opens by itself on a wide screen', true);
  await p.click('#btnMembers');
  await sleep(500);
  ok('the button closes it', await p.locator('#rightPanel').evaluate(n => n.classList.contains('hidden')));
  await p.click('#btnMembers');
  await p.waitForSelector('#rightPanel:not(.hidden)');
  const boxes = await p.evaluate(() => {
    const a = document.querySelector('.stream-col').getBoundingClientRect();
    const r = document.querySelector('#rightPanel').getBoundingClientRect();
    return { streamRight: Math.round(a.right), panelLeft: Math.round(r.left), pos: getComputedStyle(document.querySelector('#rightPanel')).position };
  });
  ok('the member list sits next to the messages', boxes.panelLeft >= boxes.streamRight - 2, JSON.stringify(boxes));
  ok('it is a column, not an overlay', boxes.pos === 'static', boxes.pos);
  ok('members are listed', await p.locator('.member-row').count() > 0);
  await p.keyboard.press('Escape');
  await sleep(400);
  ok('Escape closes the panel', await p.locator('#rightPanel').evaluate(n => n.classList.contains('hidden')));
  await p.click('#btnPins');
  await sleep(700);
  ok('pins open in the panel', /pin/i.test(await p.locator('#rpTitle').innerText()));
  await p.click('#btnThreads');
  await sleep(700);
  ok('threads open in the panel', /thread/i.test(await p.locator('#rpTitle').innerText()));
  await p.keyboard.press('Control+f');
  await sleep(800);
  ok('Ctrl+F searches this chat', /search/i.test(await p.locator('#rpTitle').innerText()));
  await p.keyboard.press('Escape');

  console.log('\n── files, profiles, calls ──');
  await p.setInputFiles('#fileInput', { name: 'tiny.png', mimeType: 'image/png', buffer: PNG });
  await sleep(2500);
  const sendVisible = await p.locator('#sendBtn').isVisible();
  if (sendVisible) { await p.click('#sendBtn'); await sleep(2000); }
  ok('attaching a picture works on a PC', await p.locator('.att-image, .att-file').count() > 0);
  await p.evaluate(c => { location.hash = '#/r/' + c; }, dm.code);
  await p.waitForSelector('#viewChat:not(.hidden)');
  await sleep(1400);
  ok('a private chat offers a call', await p.locator('#btnCall').isVisible());
  await p.evaluate(c => { location.hash = '#/r/' + c; }, group.code);
  await sleep(1400);
  ok('a group does not pretend to call one person', await p.locator('#btnCall').isHidden());
  await p.click('#railFriends');
  await p.waitForSelector('#viewFriends:not(.hidden)');
  await p.locator('.ftab', { hasText: 'All' }).click();
  await sleep(800);
  ok('friends have a call button', await p.locator('.friend-row .round-btn.call').count() > 0);
  await p.locator('.friend-row .fr-name').first().click();
  await p.waitForSelector('.modal', { timeout: 10000 });
  const profileText = await p.locator('.modal').innerText();
  ok('a profile card opens', /Desk Pal/.test(profileText), profileText.slice(0, 80));
  ok('it offers Message and Call', /Message/.test(profileText) && /Call/.test(profileText));
  await p.keyboard.press('Escape');
  await sleep(500);

  console.log('\n── every friends tab ──');
  for (const tab of ['Online', 'All', 'Pending', 'Blocked', 'Add friend']) {
    await p.locator('.ftab', { hasText: tab }).first().click();
    await sleep(600);
    const body = await p.locator('#friendsBody').innerText();
    ok(`the ${tab} tab renders`, body.length > 0, body.slice(0, 60));
  }
  await p.locator('.ftab', { hasText: 'Pending' }).click();
  await sleep(700);
  ok('a pending request can be accepted', await p.locator('.friend-row .round-btn.good').count() > 0);

  console.log('\n── every settings pane ──');
  await p.click('#railSettings');
  await p.waitForSelector('.settings-layout');
  const panes = ['My account', 'Nitro', 'Profile', 'Appearance', 'Notifications', 'Privacy & safety', 'Devices', 'Your data', 'Desktop app', 'Keybinds'];
  for (const label of panes) {
    await p.locator('.sn-item', { hasText: label }).first().click();
    await sleep(600);
    const text = await p.locator('.settings-pane').innerText();
    ok(`${label} pane renders on a PC`, text.trim().length > 20, text.slice(0, 60));
  }
  await p.locator('.sn-item', { hasText: 'Notifications' }).first().click();
  await sleep(600);
  const notif = await p.locator('.settings-pane').innerText();
  ok('notifications can be turned off here', /Notifications on this device/.test(notif));
  ok('and tested', /Send a test notification/.test(notif));
  const layout = await p.evaluate(() => getComputedStyle(document.querySelector('.settings-layout')).gridTemplateColumns);
  ok('settings keep their two-column layout', layout.split(' ').length === 2, layout);
  await p.keyboard.press('Escape');
  await sleep(500);

  console.log('\n── status, and no overflow ──');
  await p.click('#meStatusBtn');
  await p.waitForSelector('.modal', { timeout: 8000 });
  ok('the status picker opens', /Do not disturb/i.test(await p.locator('.modal').innerText()));
  await p.keyboard.press('Escape');
  await sleep(400);
  ok('no sideways scrolling at 1440', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

  console.log('\n── an even bigger screen ──');
  await p.setViewportSize({ width: 1920, height: 1080 });
  await sleep(900);
  ok('the list gets wider', await p.evaluate(() => document.querySelector('#sidebar').getBoundingClientRect().width >= 290));
  ok('still no sideways scrolling', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await p.locator('#groupList .chat-item').first().click();
  await p.waitForSelector('#viewChat:not(.hidden)');
  await sleep(1200);
  ok('the chat is still usable', await p.locator('#input').isVisible());
  ok('the member column fits too', await p.locator('#rightPanel').isVisible());
  await p.click('#railHome');
  await sleep(900);
  ok('home still renders', await p.locator('.home-row').count() > 0);

  console.log('\n── the phone has nothing the PC lacks ──');
  const desktopNav = await p.evaluate(() => [...document.querySelectorAll('.rail button')].map(n => n.id || n.title).filter(Boolean).sort());
  const mctx = await b.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const m = await mctx.newPage();
  await signIn(m, meName);
  const phoneNav = await m.evaluate(() => [...document.querySelectorAll('.rail button')].map(n => n.id || n.title).filter(Boolean).sort());
  ok('the same navigation on both', JSON.stringify(desktopNav) === JSON.stringify(phoneNav), JSON.stringify({ desktopNav, phoneNav }));
  await m.tap('#railSettings');
  await m.waitForSelector('.settings-layout');
  const phonePanes = await m.evaluate(() => [...document.querySelectorAll('.sn-item')].map(n => n.textContent.trim()).sort());
  ok('the same settings on both', phonePanes.includes('Desktop app') && phonePanes.includes('Notifications'), JSON.stringify(phonePanes));
  await mctx.close();

  ok('no page errors on the computer', errors.length === 0, errors.slice(0, 3).join(' | '));
  await b.close();
  await api.dispose();
  console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
  if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();
