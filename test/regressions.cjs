/**
 * Regression tests for the two bugs reported from the live site:
 *   1. mobile: the closed conversation drawer left a visible sliver over the rail
 *   2. profile: dropping an image onto the avatar did nothing
 * plus the related bug found while fixing them:
 *   3. saving the profile wiped an existing profile picture
 *
 *   node test/regressions.cjs      (needs a running dev server)
 */
const path = require('node:path');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = __dirname + '/..';
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
const SHOTS = path.join(ROOT, 'test', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64');

let pass = 0; const failures = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  \u2713', name); }
  else { failures.push(name); console.log('  \u2717', name, extra); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const run = Date.now().toString(36);
  const errors = [];

  const ctx = await browser.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  const user = 'reg' + run;
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.click('#tabSignup');
  await page.fill('#authUsername', user);
  await page.fill('#authPassword', 'testpass123');
  await page.fill('#authDisplay', 'Reg Test');
  await page.click('#authSubmit');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await sleep(600);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const notNow46 = page.locator('.modal button', { hasText: 'Not now' }).first();
  if (await notNow46.count()) { await notNow46.click().catch(() => {}); await sleep(400); }

  // ── 1. the closed drawer must be completely off-screen ──────────────────
  console.log('\n\u2500\u2500 mobile drawer \u2500\u2500');
  for (const width of [360, 392, 414, 520, 700, 760]) {
    await page.setViewportSize({ width, height: 800 });
    await sleep(350);
    const m = await page.evaluate(() => {
      const sb = document.querySelector('.sidebar');
      const rail = document.querySelector('.rail');
      const r = sb.getBoundingClientRect();
      return {
        right: r.right, left: r.left, open: sb.classList.contains('open'),
        railLeft: rail.getBoundingClientRect().left,
        scrollW: document.documentElement.scrollWidth, inner: window.innerWidth,
        // what actually sits on top at the far-left edge of the screen?
        topAtEdge: (document.elementFromPoint(2, 300) || {}).className || '',
      };
    });
    ok(`drawer fully hidden at ${width}px`, m.right <= 0, `right edge = ${m.right.toFixed(1)}px`);
    ok(`rail not covered at ${width}px`, !String(m.topAtEdge).includes('sidebar'), `top element = ${m.topAtEdge}`);
    ok(`no horizontal overflow at ${width}px`, m.scrollW <= m.inner + 1, `${m.scrollW} > ${m.inner}`);
  }

  await page.setViewportSize({ width: 392, height: 784 });
  await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, 'r1-mobile-closed.png') });

  // opening it still works, and it must not cover the rail
  await page.click('#emptyMenu');
  await sleep(450);
  const openM = await page.evaluate(() => {
    const sb = document.querySelector('.sidebar');
    const r = sb.getBoundingClientRect();
    return { left: r.left, right: r.right, open: sb.classList.contains('open'), inner: window.innerWidth };
  });
  ok('drawer opens', openM.open);
  ok('open drawer starts right of the rail', openM.left >= 50, `left = ${openM.left}`);
  ok('open drawer fits on screen', openM.right <= openM.inner + 1, `${openM.right} > ${openM.inner}`);
  await page.screenshot({ path: path.join(SHOTS, 'r2-mobile-open.png') });
  await page.keyboard.press('Escape');
  await sleep(400);

  // ── 2. dropping an image onto the avatar ────────────────────────────────
  console.log('\n\u2500\u2500 avatar drop \u2500\u2500');
  await page.setViewportSize({ width: 1280, height: 900 });
  await sleep(300);
  await page.click('#railSettings');
  await page.waitForSelector('.modal');
  await page.click('.sn-item[data-key=profile]');
  await page.waitForSelector('.avatar-drop');
  ok('avatar drop zone exists', await page.locator('.avatar-drop').isVisible());

  // Build a real DataTransfer with a File and dispatch genuine drag events.
  const dropped = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const file = new File([bytes], 'pfp.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const zone = document.querySelector('.avatar-drop');
    for (const type of ['dragenter', 'dragover', 'drop']) {
      zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
    return true;
  }, PNG.toString('base64'));
  ok('drop events dispatched', dropped);

  await page.waitForFunction(
    () => document.querySelector('.modal-msg')?.textContent?.includes('picture updated'),
    { timeout: 15000 }).catch(() => {});
  const msgText = await page.locator('.modal-msg').textContent().catch(() => '');
  ok('drop uploads and applies the picture', /picture updated/i.test(msgText || ''), msgText);

  const meAfterDrop = await page.evaluate(async () => {
    const t = JSON.parse(localStorage.getItem('quasar.token'));
    const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + t } });
    return (await r.json()).user;
  });
  ok('avatar persisted server-side', !!meAfterDrop.avatar, JSON.stringify(meAfterDrop.avatar));
  ok('remove button appears', await page.locator('button:has-text("Remove picture")').isVisible());

  const imgLoads = await page.evaluate(async (url) => {
    const r = await fetch(url, { credentials: 'same-origin' });
    return { status: r.status, type: r.headers.get('content-type') };
  }, meAfterDrop.avatar);
  ok('dropped picture actually loads', imgLoads.status === 200 && /image\//.test(imgLoads.type || ''), JSON.stringify(imgLoads));
  // The preview must actually render the picture at circle size, not at the
  // source's natural size (a 1x1 source would be invisible without CSS sizing).
  const previewImg = await page.evaluate(async () => {
    const img = document.querySelector('.avatar-preview img');
    if (!img) return { present: false };
    if (!img.complete) await new Promise(r => { img.onload = r; img.onerror = r; setTimeout(r, 4000); });
    const r = img.getBoundingClientRect();
    return { present: true, natural: img.naturalWidth, w: Math.round(r.width), h: Math.round(r.height) };
  });
  ok('preview renders an img', previewImg.present, JSON.stringify(previewImg));
  ok('preview img loaded', previewImg.natural > 0, JSON.stringify(previewImg));
  ok('preview img is sized to the circle', previewImg.w >= 40 && previewImg.w <= 52, JSON.stringify(previewImg));
  await page.screenshot({ path: path.join(SHOTS, 'r3-avatar-drop.png') });

  // ── 3. saving the profile must NOT wipe the picture ─────────────────────
  console.log('\n\u2500\u2500 profile save keeps picture \u2500\u2500');
  await page.fill('.settings-pane input[maxlength="60"], .settings-pane input[type=text]', 'Renamed Reg');
  await page.click('.settings-pane button:has-text("Save profile")');
  await page.waitForFunction(
    () => document.querySelector('.modal-msg')?.textContent?.includes('Profile saved'),
    { timeout: 10000 }).catch(() => {});
  const meAfterSave = await page.evaluate(async () => {
    const t = JSON.parse(localStorage.getItem('quasar.token'));
    const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + t } });
    return (await r.json()).user;
  });
  ok('display name saved', meAfterSave.displayName === 'Renamed Reg', meAfterSave.displayName);
  ok('picture survives a profile save', !!meAfterSave.avatar, 'avatar = ' + JSON.stringify(meAfterSave.avatar));

  // explicit removal still works
  await page.click('button:has-text("Remove picture")');
  await page.waitForFunction(
    () => document.querySelector('.modal-msg')?.textContent?.includes('removed'),
    { timeout: 10000 }).catch(() => {});
  const meAfterRemove = await page.evaluate(async () => {
    const t = JSON.parse(localStorage.getItem('quasar.token'));
    const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + t } });
    return (await r.json()).user;
  });
  ok('remove picture works', !meAfterRemove.avatar, JSON.stringify(meAfterRemove.avatar));

  // ── 4. clicking the zone opens the file picker (mobile path) ────────────
  console.log('\n\u2500\u2500 click to choose \u2500\u2500');
  const chooser = page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
  await page.click('.avatar-drop');
  const fc = await chooser;
  ok('clicking the zone opens a file picker', !!fc);
  if (fc) {
    await fc.setFiles({ name: 'chosen.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction(
      () => document.querySelector('.modal-msg')?.textContent?.includes('picture updated'),
      { timeout: 15000 }).catch(() => {});
    const t = await page.locator('.modal-msg').textContent().catch(() => '');
    ok('chosen file uploads too', /picture updated/i.test(t || ''), t);
  }


  // ── 5. site owner badge ─────────────────────────────────────────────────
  console.log('\n── site owner badge ──');
  {
    const octx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const op = await octx.newPage();
    const opErrors = [];
    op.on('pageerror', e => opErrors.push(e.message));
    await op.goto(BASE, { waitUntil: 'networkidle' });
    await op.click('#tabSignup');
    await op.fill('#authUsername', 'M1RD1T0R');
    await op.fill('#authPassword', 'testpass123');
    await op.fill('#authDisplay', 'The Owner');
    await op.click('#authSubmit');
    await op.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
    await sleep(700);
    // New accounts get the notifications offer; these tests are about other things.
    await sleep(1300);
    const notNow203 = op.locator('.modal button', { hasText: 'Not now' }).first();
    if (await notNow203.count()) { await notNow203.click().catch(() => {}); await sleep(400); }

    const meOwner = await op.evaluate(async () => {
      const t = JSON.parse(localStorage.getItem('quasar.token'));
      const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + t } });
      return (await r.json()).user;
    });
    ok('owner account is flagged', meOwner.isOwner === true);
    ok('handle keeps its capitalisation', meOwner.usernameDisplay === 'M1RD1T0R', meOwner.usernameDisplay);
    ok('login handle stays canonical', meOwner.username === 'm1rd1t0r', meOwner.username);

    // own settings card shows the badge
    await op.click('#railSettings');
    await op.waitForSelector('.modal');
    ok('badge on own account card', await op.locator('.profile-card .owner-tag').first().isVisible());
    ok('owner line on own card', await op.locator('.profile-owner-line').first().isVisible());
    await op.screenshot({ path: path.join(SHOTS, 'r4-owner-card.png') });
    await op.keyboard.press('Escape');
    await sleep(300);

    // create a group, post, and check the badge on the message
    await op.click('#railNewRoom');
    await op.waitForSelector('.modal');
    await op.fill('.modal input[type=text]', 'Owner Lounge');
    await op.click('.modal-foot .btn-primary');
    await sleep(1200);
    await op.fill('#input', 'I run this place');
    await op.press('#input', 'Enter');
    await sleep(900);
    ok('badge on the owner message', await op.locator('.msg .owner-tag').first().isVisible());
    const badgeText = await op.locator('.msg .owner-tag').first().textContent();
    ok('badge reads OWNER', /OWNER/.test(badgeText || ''), badgeText);
    await op.screenshot({ path: path.join(SHOTS, 'r5-owner-message.png') });

    // a second account must NOT get a badge, and must SEE the owner's badge
    const gctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const gp = await gctx.newPage();
    const guestName = 'guest' + Date.now().toString(36);
    await gp.goto(BASE, { waitUntil: 'networkidle' });
    await gp.click('#tabSignup');
    await gp.fill('#authUsername', guestName);
    await gp.fill('#authPassword', 'testpass123');
    await gp.click('#authSubmit');
    await gp.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
    await sleep(600);
    // New accounts get the notifications offer; these tests are about other things.
    await sleep(1300);
    const notNow247 = gp.locator('.modal button', { hasText: 'Not now' }).first();
    if (await notNow247.count()) { await notNow247.click().catch(() => {}); await sleep(400); }
    const guestMe = await gp.evaluate(async () => {
      const t = JSON.parse(localStorage.getItem('quasar.token'));
      const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + t } });
      return (await r.json()).user;
    });
    ok('a normal account gets no badge', guestMe.isOwner === false);

    const code = await op.evaluate(() => location.hash.replace('#/r/', ''));
    await gp.evaluate(async (c) => {
      const t = JSON.parse(localStorage.getItem('quasar.token'));
      await fetch('/api/rooms/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t },
        body: JSON.stringify({ code: c }),
      });
    }, code);
    await gp.reload({ waitUntil: 'networkidle' });
    await sleep(1200);
    const items = gp.locator('.chat-item');
    for (let i = 0; i < await items.count(); i++) {
      const n = await items.nth(i).locator('.chat-item-name').textContent().catch(() => '');
      if ((n || '').includes('Owner Lounge')) { await items.nth(i).click(); break; }
    }
    await sleep(1200);
    ok('guest sees the owner badge', await gp.locator('.msg .owner-tag').first().isVisible());
    ok('guest has no badge of their own', (await gp.locator('.me-owner-tag .owner-tag').count()) === 0);
    await gp.screenshot({ path: path.join(SHOTS, 'r6-owner-seen-by-guest.png') });

    // forging the flag through the API must fail
    const forged = await gp.evaluate(async () => {
      const t = JSON.parse(localStorage.getItem('quasar.token'));
      const r = await fetch('/api/me/profile', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t },
        body: JSON.stringify({ isOwner: true, is_owner: true }),
      });
      return (await r.json()).user.isOwner;
    });
    ok('badge cannot be forged via the API', forged === false, String(forged));
    ok('no page errors in owner contexts', opErrors.length === 0, opErrors.join(' | '));
    await octx.close(); await gctx.close();
  }

  console.log('\n\u2500\u2500 console \u2500\u2500');
  ok('no page errors', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${failures.length ? '\u274c' : '\u2705'}  ${pass} passed, ${failures.length} failed`);
  if (failures.length) console.log('Failures: ' + failures.join(' | '));
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
