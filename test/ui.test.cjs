/**
 * QUASAR browser suite — two real Chromium browsers chatting with each other,
 * plus a mobile viewport and a WebSocket-blocked context that must fall back
 * to polling. Requires a running dev server and `npm i -D playwright`.
 *
 *   npm run dev          # in one terminal
 *   npm run test:ui      # in another
 *
 * Screenshots land in test/screenshots/.
 */
const path = require('node:path');
const ROOT = __dirname + '/..';
const { chromium } = require('playwright');
const fs = require('fs');

const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
const SHOTS = path.join(ROOT, 'test', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0; const failures = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { failures.push(name); console.log('  ✗', name, extra ?? ''); }
};

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const suffix = Math.random().toString(36).slice(2, 7);
  const nova = 'nova_' + suffix, lyra = 'lyra_' + suffix;
  const errors = [];

  const mkCtx = async (opts = {}, track = true) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
    const page = await ctx.newPage();
    if (track) {
      page.on('pageerror', e => errors.push('pageerror: ' + e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    }
    return { ctx, page };
  };

  const openChat = async (page, name) => {
    await page.evaluate(n => {
      const items = [...document.querySelectorAll('.chat-item')];
      const t = items.find(i => i.querySelector('.chat-item-name')?.textContent === n);
      if (t) t.click(); else location.hash = '#/r/' + n;
    }, name);
    await sleep(1600);
  };

  const signup = async (page, username, display) => {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.click('#tabSignup');
    await page.fill('#authUsername', username);
    await page.fill('#authPassword', 'stardust123');
    await page.fill('#authDisplay', display);
    await page.click('#authSubmit');
    await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
    await sleep(700);
    // New accounts get the notifications offer; these tests are about other things.
    await sleep(1300);
    const notNow58 = page.locator('.modal button', { hasText: 'Not now' }).first();
    if (await notNow58.count()) { await notNow58.click().catch(() => {}); await sleep(400); }
  };

  const A = await mkCtx();
  const B = await mkCtx();

  console.log('\n── signup & shell ──');
  await signup(A.page, nova, 'Nova');
  ok('Nova signed up', await A.page.isVisible('#app'));
  ok('rail visible', await A.page.isVisible('.rail'));
  ok('empty state shown', await A.page.isVisible('#viewEmpty'));
  await A.page.screenshot({ path: SHOTS + '/01-empty.png' });
  await signup(B.page, lyra, 'Lyra');
  ok('Lyra signed up', await B.page.isVisible('#app'));

  console.log('\n── friends ──');
  await A.page.click('#railFriends');
  await A.page.click('.ftab[data-tab="add"]');
  await A.page.fill('#friendsBody input', lyra);
  await A.page.click('#friendsBody .btn-primary');
  await sleep(900);
  ok('request sent message', (await A.page.textContent('#friendsBody .form-msg')).includes('Request sent'));
  await B.page.click('#railFriends');
  await sleep(700);
  const badge = await B.page.textContent('#friendsBadge').catch(() => '0');
  ok('Lyra sees pending badge', badge === '1', badge);
  await B.page.click('.ftab[data-tab="pending"]');
  await sleep(400);
  await B.page.click('#friendsBody .round-btn.good');
  await sleep(900);
  await A.page.click('.ftab[data-tab="all"]');
  await sleep(600);
  ok('Nova now has a friend', (await A.page.locator('#friendsBody .friend-row').count()) === 1);
  await A.page.screenshot({ path: SHOTS + '/02-friends.png' });

  console.log('\n── profile ──');
  await A.page.click('#railSettings');
  await sleep(400);
  await A.page.click('.sn-item[data-key="profile"]');
  await sleep(300);
  const pane = A.page.locator('.settings-pane');
  await pane.locator('input[maxlength="24"]').fill('they/them');
  await pane.locator('textarea').fill('Charting the outer rim.');
  await pane.locator('.btn-primary').first().click();
  await sleep(900);
  ok('profile saved', (await pane.locator('.modal-msg.ok').textContent().catch(() => '')).includes('saved'));
  await A.page.keyboard.press('Escape');
  await sleep(300);

  console.log('\n── create group ──');
  await A.page.click('#railNewRoom');
  await sleep(300);
  await A.page.fill('.modal input[maxlength="40"]', 'Deep Space');
  await A.page.fill('.modal input[maxlength="200"]', 'Everything astronomy');
  await A.page.click('.modal-foot .btn-primary');
  await sleep(1400);
  ok('invite modal appears', await A.page.isVisible('.modal'));
  const inviteUrl = await A.page.locator('.modal input[readonly]').inputValue();
  const inviteCode = inviteUrl.split('/').pop();
  ok('invite link generated', inviteCode.length > 4, inviteUrl);
  await A.page.screenshot({ path: SHOTS + '/03-invite.png' });
  await A.page.click('.modal-foot .btn-primary');
  await sleep(600);
  ok('group open', (await A.page.textContent('#chatName')) === 'Deep Space');
  ok('topic shown', (await A.page.textContent('#chatTopic')).includes('astronomy'));
  const roomCode = await A.page.evaluate(() => location.hash.split('/').pop());

  // Lyra joins via the invite code
  await B.page.evaluate(code => { location.hash = '#/r/' + code; }, inviteCode);
  await sleep(1800);
  ok('Lyra joined via invite', (await B.page.textContent('#chatName')) === 'Deep Space');

  console.log('\n── markdown ──');
  await A.page.fill('#input', '**bold** and *italic* and ~~gone~~ and ||hidden|| and `code`');
  await A.page.keyboard.press('Enter');
  await sleep(1200);
  ok('bold rendered', await A.page.locator('#messages strong').first().isVisible());
  ok('italic rendered', await A.page.locator('#messages em').first().isVisible());
  ok('strikethrough rendered', await A.page.locator('#messages s').first().isVisible());
  ok('spoiler rendered', await A.page.locator('#messages .spoiler').first().isVisible());
  ok('inline code rendered', await A.page.locator('#messages code').first().isVisible());
  await A.page.click('#messages .spoiler');
  await sleep(200);
  ok('spoiler reveals on click', await A.page.locator('#messages .spoiler.revealed').first().isVisible());
  ok('Lyra sees it live', (await B.page.locator('#messages').textContent()).includes('bold'));

  console.log('\n── code block + quote ──');
  await A.page.fill('#input', '> a quote\n\n```js\nconst x = 1;\n```');
  await A.page.keyboard.press('Enter');
  await sleep(1100);
  ok('blockquote rendered', await A.page.locator('#messages blockquote').first().isVisible());
  ok('code block rendered', await A.page.locator('#messages pre code').first().isVisible());

  console.log('\n── XSS safety ──');
  await B.page.fill('#input', '<img src=x onerror=window.__pwned=1> <script>window.__pwned2=1</script>');
  await B.page.keyboard.press('Enter');
  await sleep(1100);
  const pwned = await A.page.evaluate(() => !!(window.__pwned || window.__pwned2));
  ok('no script execution', !pwned);
  ok('html shown as text', (await A.page.locator('#messages').textContent()).includes('<img src=x'));

  console.log('\n── mentions ──');
  await A.page.fill('#input', 'hey @' + lyra + ' look at this');
  await sleep(400);
  await A.page.keyboard.press('Enter');
  await sleep(1200);
  ok('mention chip rendered', await A.page.locator('#messages .mention').first().isVisible());
  const mentionedRow = B.page.locator('#messages .msg.mentioned');
  ok('Lyra sees mention highlight', await mentionedRow.count() > 0);

  console.log('\n── reactions ──');
  const firstMsg = A.page.locator('#messages .msg').first();
  await firstMsg.hover();
  await firstMsg.locator('.reaction-add').click();
  await sleep(500);
  ok('emoji picker opens', await A.page.isVisible('#emojiPicker'));
  const count = await A.page.locator('#emojiPicker .ep-emoji').count();
  ok('emoji picker populated', count > 50, count);
  await A.page.locator('#emojiPicker .ep-emoji').nth(3).click();
  await sleep(900);
  ok('reaction appears', await A.page.locator('#messages .reaction').first().isVisible());
  ok('reaction synced to Lyra', await B.page.locator('#messages .reaction').first().isVisible());

  console.log('\n── reply ──');
  await B.page.locator('#messages .msg').first().hover();
  await B.page.locator('#messages .msg').first().locator('.msg-tools button[title="Reply"]').click();
  await sleep(300);
  ok('reply bar shown', await B.page.isVisible('#replyBar'));
  await B.page.fill('#input', 'replying to you');
  await B.page.keyboard.press('Enter');
  await sleep(1100);
  ok('reply quote rendered', await A.page.locator('#messages .reply-quote').first().isVisible());

  console.log('\n── edit & delete ──');
  const own = A.page.locator('#messages .msg').filter({ hasText: 'bold' }).first();
  await own.hover();
  await own.locator('.msg-tools button[title="Edit"]').click();
  await sleep(300);
  await A.page.fill('#input', 'edited message content');
  await A.page.keyboard.press('Enter');
  await sleep(1100);
  ok('edit applied', (await A.page.locator('#messages').textContent()).includes('edited message content'));
  ok('edited marker shown', await A.page.locator('#messages .edited-mark').first().isVisible());
  ok('edit synced', (await B.page.locator('#messages').textContent()).includes('edited message content'));

  console.log('\n── pin ──');
  const pinTarget = A.page.locator('#messages .msg').filter({ hasText: 'edited message content' }).first();
  await pinTarget.hover();
  await pinTarget.locator('.msg-tools button[title="Pin"]').click();
  await sleep(1100);
  await A.page.click('#btnPins');
  await sleep(900);
  ok('pins panel shows message', (await A.page.textContent('#rpBody')).includes('edited message content'));
  await A.page.click('#rpClose');

  console.log('\n── bookmark ──');
  await pinTarget.hover();
  await pinTarget.locator('.msg-tools button[title="Save message"]').click();
  await sleep(800);
  await A.page.click('#railBookmarks');
  await sleep(1000);
  ok('saved view lists message', (await A.page.textContent('#savedBody')).includes('edited message content'));
  await A.page.screenshot({ path: SHOTS + '/04-saved.png' });

  console.log('\n── threads ──');
  await openChat(A.page, 'Deep Space');
  const threadParent = A.page.locator('#messages .msg').filter({ hasText: 'edited message content' }).first();
  await threadParent.hover();
  await threadParent.locator('.msg-tools button[title="Create thread"]').click();
  await sleep(1300);
  ok('thread panel opened', await A.page.isVisible('#rightPanel'));
  await A.page.fill('.thread-composer textarea', 'thread reply here');
  await A.page.locator('.thread-composer .send-btn').click();
  await sleep(1200);
  ok('thread reply visible', (await A.page.textContent('#rpBody')).includes('thread reply here'));
  ok('thread reply not in main stream', !(await A.page.textContent('#messages')).includes('thread reply here'));
  await A.page.screenshot({ path: SHOTS + '/05-thread.png' });
  await A.page.click('#rpClose');
  await sleep(400);
  ok('thread link on parent', await A.page.locator('#messages .thread-link').first().isVisible());

  console.log('\n── poll ──');
  await A.page.click('#pollBtn');
  await sleep(400);
  await A.page.fill('.modal input[maxlength="200"]', 'Best planet?');
  const optInputs = A.page.locator('.modal input[maxlength="80"]');
  await optInputs.nth(0).fill('Mars');
  await optInputs.nth(1).fill('Saturn');
  await A.page.click('.modal-foot .btn-primary');
  await sleep(1300);
  ok('poll rendered', await A.page.locator('#messages .poll-card').first().isVisible());
  await A.page.locator('#messages .poll-opt').nth(1).click();
  await sleep(900);
  ok('vote registered', (await A.page.locator('#messages .poll-opt').nth(1).getAttribute('class')).includes('voted'));
  ok('poll synced to Lyra', await B.page.locator('#messages .poll-card').first().isVisible());
  await B.page.locator('#messages .poll-opt').nth(1).click();
  await sleep(900);
  ok('vote count updates', (await A.page.locator('#messages .poll-pct').nth(1).textContent()).includes('(2)'));

  console.log('\n── attachment ──');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync('/tmp/pixel.png', png);
  await A.page.setInputFiles('#fileInput', '/tmp/pixel.png');
  await sleep(1400);
  ok('upload chip shown', await A.page.isVisible('#uploadBar .upload-chip'));
  await A.page.fill('#input', 'here is an image');
  await A.page.keyboard.press('Enter');
  await sleep(1500);
  ok('image attachment rendered', await A.page.locator('#messages .att-image img').first().isVisible());
  const imgOk = await A.page.locator('#messages .att-image img').first().evaluate(i => i.naturalWidth > 0);
  ok('image actually loads (cookie auth)', imgOk);
  await A.page.locator('#messages .att-image').first().click();
  await sleep(500);
  ok('lightbox opens', await A.page.isVisible('#lightbox img'));
  await A.page.keyboard.press('Escape');
  await sleep(300);
  ok('lightbox closes', !(await A.page.isVisible('#lightbox img')));

  console.log('\n── search ──');
  await A.page.click('#btnSearchRoom');
  await sleep(500);
  await A.page.fill('#rpBody .search-box input', 'edited');
  await sleep(1200);
  ok('search finds message', (await A.page.textContent('#rpBody')).includes('edited message content'));
  await A.page.fill('#rpBody .search-box input', 'from:' + lyra);
  await sleep(1200);
  ok('from: filter works', (await A.page.locator('#rpBody .result-card').count()) > 0);
  await A.page.click('#rpClose');

  console.log('\n── roles & moderation ──');
  await A.page.click('#btnRoomSettings');
  await sleep(700);
  await A.page.click('.sn-item[data-key="members"]');
  await sleep(900);
  const roleSelect = A.page.locator('.member-manage select').first();
  await roleSelect.selectOption('admin');
  await sleep(1200);
  ok('promoted Lyra to admin', (await A.page.textContent('.settings-pane')).includes('Lyra'));
  await A.page.click('.sn-item[data-key="audit"]');
  await sleep(900);
  ok('audit log has entries', (await A.page.locator('.audit-row').count()) > 0);
  await A.page.screenshot({ path: SHOTS + '/06-audit.png' });
  await A.page.keyboard.press('Escape');
  await sleep(400);

  console.log('\n── custom emoji ──');
  await A.page.click('#btnRoomSettings');
  await sleep(600);
  await A.page.click('.sn-item[data-key="emoji"]');
  await sleep(700);
  await A.page.fill('.settings-pane input[maxlength="32"]', 'stardust');
  await A.page.setInputFiles('.settings-pane input[type="file"]', '/tmp/pixel.png');
  await A.page.locator('.settings-pane .btn-primary').click();
  await sleep(1600);
  ok('custom emoji added', (await A.page.locator('.emoji-tile').count()) > 0);
  await A.page.keyboard.press('Escape');
  await sleep(400);
  await A.page.fill('#input', 'hello :stardust:');
  await A.page.keyboard.press('Enter');
  await sleep(1300);
  ok('custom emoji renders in message', await A.page.locator('#messages .custom-emoji').first().isVisible());

  console.log('\n── quick switcher ──');
  await A.page.keyboard.press('Control+k');
  await sleep(500);
  ok('quick switcher opens', await A.page.isVisible('#quickSwitcher .qs-box'));
  ok('switcher lists chats', (await A.page.locator('.qs-item').count()) > 0);
  await A.page.keyboard.press('Escape');
  await sleep(300);
  ok('switcher closes', !(await A.page.isVisible('#quickSwitcher .qs-box')));

  console.log('\n── DM ──');
  await A.page.click('#newDmBtn');
  await sleep(500);
  await A.page.locator('.modal .friend-row').first().click();
  await sleep(1600);
  ok('DM opened', (await A.page.textContent('#chatName')) === 'Lyra');
  await A.page.fill('#input', 'private hello');
  await A.page.keyboard.press('Enter');
  await sleep(1200);
  await B.page.evaluate(() => {
    const items = [...document.querySelectorAll('.chat-item')];
    const dm = items.find(i => i.querySelector('.chat-item-name')?.textContent === 'Nova');
    dm?.click();
  });
  await sleep(1500);
  ok('Lyra sees DM', (await B.page.textContent('#messages')).includes('private hello'));
  ok('DM isolated from group', !(await B.page.textContent('#messages')).includes('Best planet?'));

  console.log('\n── unread badge ──');
  await B.page.bringToFront();
  await openChat(B.page, 'Deep Space');
  await A.page.bringToFront();
  await openChat(A.page, 'Lyra');          // A writes in the DM, not the group
  await A.page.fill('#input', 'unread test message');
  await A.page.keyboard.press('Enter');
  await sleep(1800);
  await B.page.bringToFront();
  await sleep(1200);
  const dmBadge = await B.page.evaluate(() => {
    const items = [...document.querySelectorAll('.chat-item')];
    const dm = items.find(i => i.querySelector('.chat-item-name')?.textContent === 'Nova');
    return dm?.querySelector('.chat-badge')?.textContent || null;
  });
  ok('unread badge on the other chat', dmBadge != null, dmBadge);

  console.log('\n── persistence: new device ──');
  const C = await mkCtx();
  await C.page.goto(BASE, { waitUntil: 'networkidle' });
  await C.page.click('#tabLogin');
  await C.page.fill('#authUsername', nova);
  await C.page.fill('#authPassword', 'stardust123');
  await C.page.click('#authSubmit');
  await C.page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await sleep(1500);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const nn375 = C.page.locator('.modal button', { hasText: 'Not now' }).first();
  if (await nn375.count()) { await nn375.click().catch(() => {}); await sleep(400); }
  ok('signed in on a fresh browser', await C.page.isVisible('#app'));
  ok('chat list restored', (await C.page.locator('.chat-item').count()) >= 2);
  await openChat(C.page, 'Deep Space');
  const restored = await C.page.textContent('#messages');
  ok('messages restored', restored.includes('edited message content'));
  ok('poll restored', await C.page.locator('#messages .poll-card').first().isVisible());
  ok('attachment restored', await C.page.locator('#messages .att-image img').first().isVisible());
  ok('custom emoji restored', await C.page.locator('#messages .custom-emoji').first().isVisible());
  ok('profile restored', (await C.page.textContent('#meName')) === 'Nova');
  await C.page.screenshot({ path: SHOTS + '/07-restored.png' });

  console.log('\n── wrong password ──');
  const D = await mkCtx({}, false);
  await D.page.goto(BASE, { waitUntil: 'networkidle' });
  await D.page.click('#tabLogin');
  await D.page.fill('#authUsername', nova);
  await D.page.fill('#authPassword', 'wrongpassword');
  await D.page.click('#authSubmit');
  await sleep(1200);
  ok('wrong password refused', await D.page.isVisible('#authError'));
  ok('stays on auth screen', await D.page.isVisible('#auth'));

  console.log('\n── theme & settings ──');
  await A.page.click('#railSettings');
  await sleep(500);
  await A.page.click('.sn-item[data-key="appearance"]');
  await sleep(400);
  await A.page.locator('.settings-pane .seg button', { hasText: 'Light' }).first().click();
  await sleep(600);
  ok('light theme applies', (await A.page.getAttribute('html', 'data-theme')) === 'light');
  await A.page.screenshot({ path: SHOTS + '/08-light.png' });
  await A.page.locator('.settings-pane .seg button', { hasText: 'Dark' }).first().click();
  await sleep(500);
  await A.page.click('.sn-item[data-key="sessions"]');
  await sleep(900);
  ok('device list shown', (await A.page.locator('.session-row').count()) >= 2);
  await A.page.keyboard.press('Escape');

  console.log('\n── mobile ──');
  const M = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mp = await M.newPage();
  mp.on('pageerror', e => errors.push('mobile pageerror: ' + e.message));
  await mp.goto(BASE, { waitUntil: 'networkidle' });
  await mp.click('#tabLogin');
  await mp.fill('#authUsername', nova);
  await mp.fill('#authPassword', 'stardust123');
  await mp.click('#authSubmit');
  await mp.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await sleep(1600);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const nn424 = mp.locator('.modal button', { hasText: 'Not now' }).first();
  if (await nn424.count()) { await nn424.click().catch(() => {}); await sleep(400); }
  await openChat(mp, 'Deep Space');
  ok('mobile chat renders', await mp.isVisible('#messages'));
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok('no horizontal overflow', overflow <= 1, overflow);
  await mp.click('#chatMenu');
  await sleep(600);
  ok('mobile drawer opens', (await mp.getAttribute('#sidebar', 'class')).includes('open'));
  await mp.screenshot({ path: SHOTS + '/09-mobile.png' });

  console.log('\n── polling fallback ──');
  const P = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await P.routeWebSocket('**/ws*', ws => ws.close());
  const pp = await P.newPage();
  await pp.goto(BASE, { waitUntil: 'networkidle' });
  await pp.click('#tabLogin');
  await pp.fill('#authUsername', lyra);
  await pp.fill('#authPassword', 'stardust123');
  await pp.click('#authSubmit');
  await pp.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await sleep(1500);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const nn444 = pp.locator('.modal button', { hasText: 'Not now' }).first();
  if (await nn444.count()) { await nn444.click().catch(() => {}); await sleep(400); }
  await openChat(pp, 'Deep Space');
  await sleep(4000);
  const connClass = await pp.getAttribute('#connState', 'class');
  ok('falls back to polling', connClass.includes('poll'), connClass);
  await A.page.bringToFront();
  await openChat(A.page, 'Deep Space');
  await A.page.fill('#input', 'polling delivery check');
  await A.page.keyboard.press('Enter');
  await sleep(5000);
  ok('message arrives over polling', (await pp.textContent('#messages')).includes('polling delivery check'));

  console.log('\n── console errors ──');
  const real = errors.filter(e => !/favicon|net::ERR_FAILED.*ws|WebSocket/i.test(e));
  ok('no page errors', real.length === 0, real.slice(0, 6));

  console.log(`\n${failures.length ? '❌' : '✅'}  ${pass} passed, ${failures.length} failed`);
  if (failures.length) console.log('Failures:', failures.join(' | '));
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
