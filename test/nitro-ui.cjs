/**
 * Free Nitro in the browser: the badge, the Nitro page, picture banners,
 * emoji from another chat, jumbo emoji and a big file sent in parts.
 *
 *   npm run test:nitro-ui      (needs the dev server on :3000)
 */
const { chromium, request } = require('playwright');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 1x1 transparent PNG, used for the banner and the custom emoji.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function newAccount(p, prefix) {
  const u = prefix + Date.now().toString(36) + Math.floor(Math.random() * 999);
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.click('#tabSignup');
  await p.fill('#authUsername', u);
  await p.fill('#authPassword', 'testpass123');
  await p.click('#authSubmit');
  await p.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
  await sleep(700);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const notNow23 = p.locator('.modal button', { hasText: 'Not now' }).first();
  if (await notNow23.count()) { await notNow23.click().catch(() => {}); await sleep(400); }
  return u;
}

async function makeRoom(p, name) {
  await p.click('#railNewRoom');
  await p.waitForSelector('.modal');
  await p.fill('.modal input[type=text]', name);
  await p.click('.modal-foot .btn-primary');
  await sleep(1400);
  await p.keyboard.press('Escape');                       // the invite dialog
  await p.waitForSelector('.modal-back', { state: 'detached', timeout: 15000 }).catch(() => {});
  await sleep(500);
}

(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));

  const nitroUser = await newAccount(p, 'nitro');
  await makeRoom(p, 'Nitro Home');

  // Nitro is gifted now, so the owner hands it to this test account first.
  // A SEPARATE request context: signing the owner in through the page would
  // overwrite the page's session cookie and break image loading.
  const adminApi = await request.newContext();
  const ownerRes = await adminApi.post(BASE + '/api/auth/signup', {
    headers: { 'Content-Type': 'application/json' },
    data: JSON.stringify({ username: 'M1RD1T0R', password: 'testpass123', displayName: 'The Owner' }),
  });
  const ownerBody = await ownerRes.json();
  const ownerToken = ownerBody.token
    || (await (await adminApi.post(BASE + '/api/auth/login', {
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ username: 'M1RD1T0R', password: 'testpass123' }),
    })).json()).token;
  ok('owner account available', !!ownerToken);
  const giftRes = await adminApi.post(BASE + '/api/admin/nitro', {
    headers: { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' },
    data: JSON.stringify({ username: nitroUser, on: true }),
  });
  ok('owner gifted Nitro to the test account', giftRes.status() === 200, String(giftRes.status()));
  await p.reload({ waitUntil: 'networkidle' });
  await sleep(1200);

  console.log('\n── Nitro page ──');
  await p.click('#railSettings');
  await p.waitForSelector('.settings-layout');
  const hasTab = await p.locator('.sn-item', { hasText: 'Nitro' }).count();
  ok('Nitro tab in settings', hasTab > 0);
  await p.locator('.sn-item', { hasText: 'Nitro' }).first().click();
  await p.waitForSelector('.nitro-hero', { timeout: 10000 });
  ok('hero shows', await p.locator('.nitro-hero').isVisible());
  const heroText = await p.locator('.nitro-hero').innerText();
  ok('says the account has it', /You have Nitro/i.test(heroText), heroText);
  const perkText = await p.locator('.settings-pane').innerText();
  ok('lists unlimited files', /no file-size limit/i.test(perkText), perkText.slice(0, 200));
  ok('no gift tools for a non-moderator', !/Gift Nitro \(owner\)/.test(perkText));
  ok('lists animated avatars', /Animated profile picture/i.test(perkText));
  ok('lists banner picture', /Banner picture/i.test(perkText));
  ok('lists emoji everywhere', /every chat/i.test(perkText));
  ok('is honest about calls', /Voice and video calls/i.test(perkText) && /available to everyone/i.test(perkText));
  ok('is honest about boosts', /Server boosts/i.test(perkText));
  const offCount = await p.locator('.nitro-perk.off').count();
  ok('three unavailable perks marked', offCount === 3, String(offCount));

  console.log('\n── banner picture ──');
  await p.locator('.sn-item', { hasText: 'Profile' }).first().click();
  await p.waitForSelector('.banner-drop');
  ok('banner drop zone shows', await p.locator('.banner-drop').isVisible());
  await p.setInputFiles('.banner-drop input[type=file]', { name: 'banner.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForFunction(() => {
    const n = document.querySelector('.banner-drop');
    return n && n.style.backgroundImage && n.style.backgroundImage.includes('/api/files/');
  }, { timeout: 20000 });
  ok('banner picture applied', true);
  ok('remove button appears', await p.locator('button:has-text("Remove banner picture")').isVisible());
  const meBanner = await p.evaluate(() => window.__quasarUser?.bannerImage || null);
  await p.click('.modal-close, .modal-head button');
  await sleep(500);

  // The public profile card must show the picture and the Nitro badge.
  await p.click('#railMe');
  await p.waitForSelector('.profile-card', { timeout: 10000 }).catch(() => {});
  const cardCount = await p.locator('.profile-card').count();
  if (!cardCount) {
    await p.keyboard.press('Escape');
    await p.click('#railSettings');
    await p.waitForSelector('.settings-layout');
    await p.locator('.sn-item', { hasText: 'My account' }).first().click();
    await p.waitForSelector('.profile-card');
  }
  const bannerStyle = await p.locator('.profile-banner').first().getAttribute('style');
  ok('profile card uses the picture', /url\(/.test(bannerStyle || ''), bannerStyle);
  ok('NITRO badge on the profile', await p.locator('.profile-name .nitro-tag').first().isVisible());
  const badgeText = await p.locator('.profile-name .nitro-tag').first().innerText();
  ok('badge reads NITRO', /NITRO/.test(badgeText), badgeText);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.modal-back', { state: 'detached' }).catch(() => {});
  await sleep(400);

  console.log('\n── a gallery photo as the avatar ──');
  await p.click('#railSettings');
  await p.waitForSelector('.settings-layout');
  await p.locator('.sn-item', { hasText: 'Profile' }).first().click();
  await p.waitForSelector('.avatar-drop');
  // A real JPEG, the format a phone gallery hands over.
  const jpeg = await p.screenshot({ type: 'jpeg', quality: 70 });
  await p.setInputFiles('.avatar-drop input[type=file]', { name: 'gallery.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await p.waitForFunction(() => {
    const img = document.querySelector('.avatar-drop .avatar-preview img');
    return img && img.complete && img.naturalWidth > 0;
  }, { timeout: 30000 });
  ok('JPEG avatar uploads and displays', true);
  const okMsg = await p.locator('.modal-msg').first().innerText().catch(() => '');
  ok('no error after the upload', !/could not|not saved|failed/i.test(okMsg), okMsg);

  // A format the browser cannot decode must fail loudly, not silently.
  await p.setInputFiles('.avatar-drop input[type=file]', {
    name: 'photo.heic', mimeType: 'image/heic', buffer: Buffer.from('not a real heic file at all'),
  });
  await p.waitForFunction(() => {
    const n = document.querySelector('.modal-msg.err');
    return n && n.textContent && n.textContent.length > 10;
  }, { timeout: 30000 });
  const heicMsg = await p.locator('.modal-msg.err').first().innerText();
  ok('unreadable format explains itself', /screenshot|gallery|could not be read/i.test(heicMsg), heicMsg);
  const stillThere = await p.evaluate(() => {
    const img = document.querySelector('.avatar-drop .avatar-preview img');
    return !!(img && img.naturalWidth > 0);
  });
  ok('the good avatar was not wiped', stillThere);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.modal-back', { state: 'detached' }).catch(() => {});
  await sleep(400);

  console.log('\n── emoji from another chat ──');
  // Add a custom emoji in this chat through the room settings.
  const code = await p.evaluate(() => (location.hash.match(/#\/(?:r|t)\/([a-z0-9-]+)/i) || [])[1]);
  ok('room code read from the address', !!code, String(code));
  const token = await p.evaluate(() => JSON.parse(localStorage.getItem('quasar.token')));
  const up = await p.request.post(BASE + '/api/upload', {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'image/png', 'X-Filename': 'blob.png' }, data: PNG,
  });
  const upBody = await up.json();
  const add = await p.request.post(`${BASE}/api/rooms/${code}/emoji`, {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    data: JSON.stringify({ name: 'blobwave', key: upBody.key }),
  });
  ok('emoji created over the API', add.status() === 201, String(add.status()));

  // Second chat, joined by the same account.
  const room2 = await p.request.post(BASE + '/api/rooms', {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    data: JSON.stringify({ name: 'Nitro Away' }),
  });
  const code2 = (await room2.json()).code;
  await p.goto(BASE + '#/r/' + code2, { waitUntil: 'networkidle' });
  await sleep(1500);
  await p.click('#emojiBtn');
  await p.waitForSelector('#emojiPicker:not(.hidden)');
  const pickerText = await p.locator('#emojiPicker').innerText();
  ok('picker offers other chats emoji', /other chats/i.test(pickerText), pickerText.slice(0, 160));
  const customBtn = p.locator('#emojiPicker .ep-emoji img[alt=blobwave]');
  ok('the emoji itself is listed', await customBtn.count() > 0);
  await customBtn.first().click();
  await sleep(300);
  const inputValue = await p.inputValue('#input');
  ok('inserts :blobwave:', inputValue.includes(':blobwave:'), inputValue);
  await p.click('#sendBtn');
  await sleep(1200);
  const rendered = await p.locator('#messages .custom-emoji').count();
  ok('renders as an image in the other chat', rendered > 0, String(rendered));

  console.log('\n── jumbo emoji ──');
  await p.fill('#input', '🎉🎉🎉');
  await p.click('#sendBtn');
  await sleep(1200);
  ok('emoji-only message is jumbo', await p.locator('.msg-body.jumbo-emoji').count() > 0);
  await p.fill('#input', 'look at this 🎉');
  await p.click('#sendBtn');
  await sleep(1200);
  const jumbo = await p.locator('.msg-body.jumbo-emoji').count();
  ok('mixed text stays normal size', jumbo === 1, String(jumbo));

  console.log('\n── a big file, sent in parts ──');
  const big = Buffer.alloc(9 * 1024 * 1024, 3);
  await p.setInputFiles('#fileInput', { name: 'holiday.mp4', mimeType: 'video/mp4', buffer: big });
  await p.waitForSelector('.upload-chip', { timeout: 30000 });
  await p.waitForFunction(() => {
    const chip = document.querySelector('.upload-chip');
    return chip && !chip.classList.contains('pending');
  }, { timeout: 90000 });
  ok('9 MB file attached', true);
  const chipText = await p.locator('.upload-chip').first().innerText();
  ok('chip names the file', /holiday\.mp4/.test(chipText), chipText);
  await p.click('#sendBtn');
  await sleep(2000);
  const attachment = await p.locator('#messages .attachments').count();
  ok('message with the attachment sent', attachment > 0, String(attachment));
  ok('video player rendered', await p.locator('#messages .att-video video').count() > 0);
  // Videos show a player rather than a size label, so check the stored bytes.
  const state = await p.request.get(`${BASE}/api/rooms/${code2}/state?since=0&rev=-1`, {
    headers: { Authorization: 'Bearer ' + token },
  });
  const msgs = (await state.json()).messages || [];
  const att = msgs.flatMap(m => m.attachments || []).find(a => a.filename === 'holiday.mp4');
  ok('all 9 MB stored', att?.size === 9 * 1024 * 1024, String(att?.size));

  console.log('\n── installable app ──');
  const manifestLink = await p.locator('link[rel=manifest]').getAttribute('href');
  ok('page links the manifest', manifestLink === '/manifest.webmanifest', manifestLink);
  const swReady = await p.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.getRegistration();
    return !!reg;
  });
  ok('service worker registered', swReady);
  const cached = await p.evaluate(async () => {
    const keys = await caches.keys();
    if (!keys.length) return { shells: 0, api: 0 };
    const c = await caches.open(keys[0]);
    const reqs = await c.keys();
    return {
      shells: reqs.filter(r => new URL(r.url).pathname === '/').length,
      api: reqs.filter(r => new URL(r.url).pathname.startsWith('/api/')).length,
    };
  });
  ok('offline shell cached', cached.shells > 0, JSON.stringify(cached));
  ok('no private data cached', cached.api === 0, JSON.stringify(cached));


  console.log('\n── on a phone ──');
  const mctx = await b.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const m = await mctx.newPage();
  const mErrors = [];
  m.on('pageerror', e => mErrors.push(String(e)));
  const phoneUser = await newAccount(m, 'nitrom');
  await makeRoom(m, 'Phone Nitro');
  await adminApi.post(BASE + '/api/admin/nitro', {
    headers: { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' },
    data: JSON.stringify({ username: phoneUser, on: true }),
  });
  await m.reload({ waitUntil: 'networkidle' });
  await sleep(1200);
  await m.click('#railSettings');
  await m.waitForSelector('.settings-layout');
  await m.locator('.sn-item', { hasText: 'Nitro' }).first().click();
  await m.waitForSelector('.nitro-hero');
  const heroBox = await m.locator('.nitro-hero').boundingBox();
  ok('Nitro page fits the phone width', heroBox && heroBox.x >= 0 && heroBox.x + heroBox.width <= 393, JSON.stringify(heroBox));
  const overflow = await m.evaluate(() => {
    const pane = document.querySelector('.settings-pane');
    return pane ? pane.scrollWidth - pane.clientWidth : 999;
  });
  ok('no sideways scrolling', overflow <= 1, String(overflow));
  const firstPerk = await m.locator('.nitro-perk').first().boundingBox();
  ok('perks are readable', firstPerk && firstPerk.height > 20, JSON.stringify(firstPerk));
  await m.locator('.sn-item', { hasText: 'Profile' }).first().click();
  await m.waitForSelector('.banner-drop');
  const dropBox = await m.locator('.banner-drop').boundingBox();
  ok('banner zone big enough to tap', dropBox && dropBox.height >= 44 && dropBox.width > 150, JSON.stringify(dropBox));
  await m.setInputFiles('.banner-drop input[type=file]', { name: 'phone.png', mimeType: 'image/png', buffer: PNG });
  await m.waitForFunction(() => {
    const n = document.querySelector('.banner-drop');
    return n && n.style.backgroundImage && n.style.backgroundImage.includes('/api/files/');
  }, { timeout: 20000 });
  ok('banner upload works on a phone', true);
  // The composer must still be reachable with the settings modal closed.
  await m.keyboard.press('Escape');
  await m.waitForSelector('.modal-back', { state: 'detached' }).catch(() => {});
  await sleep(500);
  const sendVisible = await m.locator('#sendBtn').isVisible();
  ok('send button still visible', sendVisible);

  console.log('\n── emoji picker on a phone ──');
  await m.tap('#emojiBtn');
  await m.waitForSelector('#emojiPicker:not(.hidden)', { timeout: 10000 });
  ok('picker opens on tap', await m.locator('#emojiPicker').isVisible());
  const stoleFocus = await m.evaluate(() => document.activeElement === document.querySelector('.ep-search input'));
  ok('does not pop the keyboard open', stoleFocus === false);

  // The on-screen keyboard shrinks the window. That used to close the picker.
  await m.setViewportSize({ width: 392, height: 480 });
  await sleep(500);
  ok('stays open when the keyboard appears', await m.locator('#emojiPicker').isVisible());
  const box = await m.locator('#emojiPicker').boundingBox();
  ok('still fully on screen', box && box.y >= 0 && box.y + box.height <= 481, JSON.stringify(box));

  // Rotate back, then actually pick one.
  await m.setViewportSize({ width: 392, height: 784 });
  await sleep(400);
  ok('survives rotating back', await m.locator('#emojiPicker').isVisible());
  const target = m.locator('#emojiPicker .ep-emoji').nth(3);
  const chosen = (await target.innerText()).trim();
  await target.tap();
  await sleep(400);
  const picked = await m.inputValue('#input');
  ok('tapping an emoji inserts it', picked.includes(chosen), `wanted ${chosen} got "${picked}"`);
  ok('picker closes after choosing', await m.locator('#emojiPicker').isHidden());

  // And it can be dismissed on purpose with the X.
  await m.fill('#input', '');
  await m.tap('#emojiBtn');
  await m.waitForSelector('#emojiPicker:not(.hidden)');
  const tapSize = await m.evaluate(() => {
    const b = document.querySelector('#emojiPicker .ep-emoji');
    return b ? b.getBoundingClientRect().height : 0;
  });
  ok('emoji buttons are finger-sized', tapSize >= 40, String(tapSize));
  await m.tap('.ep-close');
  await sleep(300);
  ok('X closes it', await m.locator('#emojiPicker').isHidden());
  ok('no page errors on the phone', mErrors.length === 0, mErrors.slice(0, 2).join(' | '));
  await mctx.close();

  console.log('\n── console ──');
  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  await b.close();
  console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
  if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();
