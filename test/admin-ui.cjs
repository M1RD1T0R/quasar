/**
 * Owner & staff in the browser: the red STAFF badge, gift-Nitro tools, the ban
 * dialog (presets, custom length, IP toggle), the status picker on a phone,
 * and the notification switch.
 *
 *   npm run test:admin-ui     (dev server on :3000, fresh database)
 */
const { chromium, request } = require('playwright');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function closeAll(p) {
  for (let i = 0; i < 4; i++) {
    if (!(await p.locator('.modal-back').count())) return;
    await p.keyboard.press('Escape');
    await sleep(350);
  }
}

async function newAccount(p, prefix) {
  const u = prefix + Date.now().toString(36) + Math.floor(Math.random() * 999);
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.click('#tabSignup');
  await p.fill('#authUsername', u);
  await p.fill('#authPassword', 'testpass123');
  await p.click('#authSubmit');
  await p.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
  await sleep(800);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const notNow29 = p.locator('.modal button', { hasText: 'Not now' }).first();
  if (await notNow29.count()) { await notNow29.click().catch(() => {}); await sleep(400); }
  return u;
}

async function closeAll(p) {
  for (let i = 0; i < 4; i++) {
    if (!(await p.locator('.modal-back').count())) return;
    await p.keyboard.press('Escape');
    await sleep(350);
  }
}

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

  // Owner in a browser, staff and a civilian over the API.
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.click('#tabSignup');
  await p.fill('#authUsername', 'M1RD1T0R');
  await p.fill('#authPassword', 'testpass123');
  await p.fill('#authDisplay', 'The Owner');
  await p.click('#authSubmit');
  await p.waitForSelector('#app:not(.hidden)', { timeout: 20000 });
  await sleep(900);
  // New accounts get the notifications offer; these tests are about other things.
  await sleep(1300);
  const notNow64 = p.locator('.modal button', { hasText: 'Not now' }).first();
  if (await notNow64.count()) { await notNow64.click().catch(() => {}); await sleep(400); }

  const staffAcc = await j('/api/auth/signup', { method: 'POST', body: { username: 'realghxzt', password: 'testpass123', displayName: 'Real Ghxzt' } });
  const civAcc = await j('/api/auth/signup', { method: 'POST', body: { username: 'civilian', password: 'testpass123', displayName: 'Civilian' } });
  ok('staff account created', staffAcc.status === 201);
  ok('staff flag set by the server', staffAcc.data.user.isStaff === true);

  console.log('\n── the red staff badge ──');
  await p.evaluate(() => fetch('/api/friends', { headers: { Authorization: 'Bearer ' + JSON.parse(localStorage.getItem('quasar.token')) } }));
  // Open the staff profile through the app's own lookup.
  await p.evaluate
(async () => {
    const mod = await import('/js/modals.js');
    await mod.profileDialog('realghxzt');
  });
  await p.waitForSelector('.profile-card', { timeout: 10000 });
  ok('STAFF badge on their profile', await p.locator('.profile-name .staff-tag').isVisible());
  const tagText = await p.locator('.profile-name .staff-tag').innerText();
  ok('badge reads STAFF', /STAFF/.test(tagText), tagText);
  const colour = await p.locator('.profile-name .staff-tag').evaluate(n => getComputedStyle(n).backgroundImage);
  ok('badge is red', /224, 27, 60|255, 95, 109/.test(colour), colour);
  ok('staff line shown', await p.locator('.profile-staff-line').isVisible());
  ok('staff has Nitro by role', await p.locator('.profile-name .nitro-tag').isVisible());

  console.log('\n── owner tools on a profile ──');
  ok('owner tools section', await p.locator('.mod-tools').isVisible());
  const toolText = await p.locator('.mod-tools').innerText();
  ok('labelled Owner tools', /owner tools/i.test(toolText), toolText);
  ok('can remove staff', /Remove staff/.test(toolText));
  ok('can ban', /Ban from site/.test(toolText));
  await closeAll(p);
  // The owner's own card must never offer moderation tools.
  await p.evaluate(async () => { const m = await import('/js/modals.js'); await m.profileDialog('M1RD1T0R'); });
  await p.waitForSelector('.profile-card');
  ok('no ban tools on the owner card', await p.locator('.mod-tools').count() === 0);
  ok('owner badge still shown', await p.locator('.profile-name .owner-tag').isVisible());
  await closeAll(p);

  console.log('\n── gifting Nitro from the profile ──');
  await p.evaluate
(async () => { const m = await import('/js/modals.js'); await m.profileDialog('civilian'); });
  await p.waitForSelector('.profile-card');
  ok('gift button offered', await p.locator('.mod-buttons button', { hasText: 'Gift Nitro' }).isVisible());
  ok('civilian has no Nitro badge yet', await p.locator('.profile-name .nitro-tag').count() === 0);
  await p.locator('.mod-buttons button', { hasText: 'Gift Nitro' }).click();
  await p.waitForSelector('.profile-name .nitro-tag', { timeout: 15000 });
  ok('badge appears after gifting', true);
  const civNitro = await j('/api/nitro', { token: civAcc.data.token });
  ok('server agrees', civNitro.data.enabled === true);
  await p.locator('.mod-buttons button', { hasText: 'Remove Nitro' }).click();
  await p.waitForFunction(() => !document.querySelector('.profile-name .nitro-tag'), { timeout: 15000 });
  ok('and can be taken back', true);

  console.log('\n── the ban dialog ──');
  await p.locator('.mod-buttons button', { hasText: 'Ban from site' }).click();
  await p.waitForSelector('.ban-presets', { timeout: 10000 });
  const presets = await p.locator('.ban-preset').allInnerTexts();
  ok('1 hour preset', presets.some(t => /1 hour/.test(t)), presets.join(','));
  ok('forever preset', presets.some(t => /Forever/.test(t)));
  ok('custom option', presets.some(t => /Custom/.test(t)));
  ok('IP toggle present', await p.locator('.modal .toggle').isVisible());
  await p.locator('.ban-preset', { hasText: 'Custom' }).click();
  await p.waitForSelector('.ban-custom:not(.hidden)');
  await p.fill('.ban-custom input', '3');
  await p.selectOption('.ban-custom select', '60');
  await sleep(300);
  const summary = await p.locator('.modal .sp-note').first().innerText();
  ok('custom length summarised', /3 hour/.test(summary), summary);
  await p.fill('.modal input[placeholder^="Reason"]', 'testing the ban dialog');
  await p.locator('.modal .btn-danger').click();
  await sleep(1200);                     // the profile dialog reopens underneath
  await closeAll(p);
  const banned = await j('/api/me', { token: civAcc.data.token });
  ok('the ban took effect', banned.status === 403, String(banned.status));
  await closeAll(p);
  const leftMs = banned.data.banned.until - Date.now();
  ok('it is a 3 hour ban', leftMs > 2.9 * 3600000 && leftMs <= 3 * 3600000, String(Math.round(leftMs / 60000)) + ' min');
  ok('reason carried through', /testing the ban dialog/.test(banned.data.error || ''), banned.data.error);
  await j('/api/admin/unban', { method: 'POST', token: (await j('/api/auth/login', { method: 'POST', body: { username: 'M1RD1T0R', password: 'testpass123' } })).data.token, body: { username: 'civilian' } });
  const back = await j('/api/me', { token: civAcc.data.token });
  ok('unban restores access', back.status === 200);

  console.log('\n── gift roster in settings ──');
  await p.click('#railSettings');
  await p.waitForSelector('.settings-layout');
  await p.locator('.sn-item', { hasText: 'Nitro' }).first().click();
  await p.waitForSelector('.nitro-hero');
  await p.waitForSelector('.nitro-roster', { timeout: 10000 });
  const rosterText = await p.locator('.settings-pane').innerText();
  ok('owner sees the gift box', /Gift Nitro \(owner\)/.test(rosterText), rosterText.slice(0, 120));
  ok('roster lists staff', /realghxzt/i.test(rosterText));
  await p.fill('.settings-pane input[type=text]', 'civilian');
  await p.locator('.settings-pane button', { hasText: 'Gift Nitro' }).click();
  await p.waitForFunction(() => {
    const n = document.querySelector('.modal-msg.ok');
    return n && /gifted/i.test(n.textContent);
  }, { timeout: 15000 });
  ok('gifting by username works', true);
  await p.waitForFunction(() => /civilian/i.test(document.querySelector('.nitro-roster')?.textContent || ''), null, { timeout: 15000 });
  const rosterAfter = await p.locator('.nitro-roster').innerText();
  ok('they appear in the roster', /civilian/i.test(rosterAfter), rosterAfter);

  console.log('\n── site bans page ──');
  await j('/api/admin/ban', { method: 'POST', token: (await j('/api/auth/login', { method: 'POST', body: { username: 'M1RD1T0R', password: 'testpass123' } })).data.token, body: { username: 'civilian', minutes: 120, reason: 'listed here' } });
  await p.locator('.sn-item', { hasText: 'Site bans' }).first().click();
  await p.waitForSelector('.nitro-roster', { timeout: 10000 });
  await p.waitForFunction(() => /civilian/.test(document.querySelector('.nitro-roster')?.textContent || ''), null, { timeout: 15000 });
  const banList = await p.locator('.nitro-roster').innerText();
  ok('the ban is listed', /civilian/.test(banList), banList);
  ok('shows the reason', /listed here/.test(banList), banList);
  ok('shows an end time', /until/.test(banList), banList);
  await p.locator('.nitro-person button', { hasText: 'Lift' }).first().click();
  await p.waitForFunction(() => /Nobody is banned/.test(document.querySelector('.nitro-roster')?.textContent || ''), null, { timeout: 15000 });
  ok('lifting from the list works', true);
  const civ2 = await j('/api/me', { token: civAcc.data.token });
  ok('access restored', civ2.status === 200, String(civ2.status));

  console.log('\n── notifications switch ──');
  await p.locator('.sn-item', { hasText: 'Notifications' }).first().click();
  await p.waitForSelector('.settings-pane');
  const notifText = await p.locator('.settings-pane').innerText();
  ok('device notification toggle', /Notifications on this device/.test(notifText), notifText.slice(0, 140));
  ok('test button offered', /Send a test notification/.test(notifText));
  ok('explains staying signed in', /stay signed in for a year/i.test(notifText));

  console.log('\n── status on a phone ──');
  const mctx = await b.newContext({ viewport: { width: 392, height: 784 }, hasTouch: true, isMobile: true });
  const m = await mctx.newPage();
  const mErrors = [];
  m.on('pageerror', e => mErrors.push(String(e)));
  await newAccount(m, 'phone');
  // Reachable from Settings without hunting through the drawer.
  await m.tap('#railSettings');
  await m.waitForSelector('.settings-layout');
  await m.locator('.sn-item', { hasText: 'My account' }).first().click();
  await m.waitForSelector('.settings-pane');
  const statusRow = m.locator('.setting-row', { hasText: 'Your status' });
  ok('status row in settings', await statusRow.isVisible());
  await statusRow.locator('button', { hasText: 'Change' }).tap();
  await m.waitForSelector('.modal', { timeout: 10000 });
  const options = await m.locator('.modal .friend-row').allInnerTexts();
  ok('all four choices shown', ['Online', 'Idle', 'Do not disturb', 'Invisible'].every(x => options.some(o => o.includes(x))), options.join(' | '));
  const box = await m.locator('.modal').boundingBox();
  ok('dialog fits the phone', box && box.x >= 0 && box.x + box.width <= 393, JSON.stringify(box));
  await m.locator('.modal .friend-row', { hasText: 'Do not disturb' }).tap();
  await m.waitForSelector('.modal-back', { state: 'detached', timeout: 10000 });
  await sleep(600);
  const meStatus = await m.evaluate
(async () => {
    const t = JSON.parse(localStorage.getItem('quasar.token'));
    const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + t } });
    return (await r.json()).user.status;
  });
  ok('choice actually saved', meStatus === 'dnd', meStatus);
  console.log('\n── an account without Nitro ──');
  await m.tap('#railSettings');
  await m.waitForSelector('.settings-layout');
  await m.locator('.sn-item', { hasText: 'Nitro' }).first().tap();
  await m.waitForSelector('.nitro-hero');
  const lockedText = await m.locator('.settings-pane').innerText();
  ok('says Nitro is a gift', /Nitro is a gift/.test(lockedText), lockedText.slice(0, 120));
  ok('marked as not on the account', /Not on this account yet/.test(lockedText));
  ok('lists what a gift unlocks', /What a gift unlocks/.test(lockedText));
  ok('shows the current limits', /Right now your account has/.test(lockedText));
  ok('no gift box for an ordinary account', !/Gift Nitro \(staff\)|Gift Nitro \(owner\)/.test(lockedText));
  await m.locator('.sn-item', { hasText: 'Profile' }).first().tap();
  await m.waitForSelector('.banner-drop');
  const profileText = await m.locator('.settings-pane').innerText();
  ok('banner explained as needing Nitro', /Needs Nitro/.test(profileText), profileText.slice(0, 200));
  const lim = await m.evaluate(async () => {
    const t = JSON.parse(localStorage.getItem('quasar.token'));
    const r = await fetch('/api/upload/limits', { headers: { Authorization: 'Bearer ' + t } });
    return r.json();
  });
  ok('8 MB file cap enforced', lim.maxBytes === 8 * 1024 * 1024, JSON.stringify(lim).slice(0, 120));
  ok('200 MB quota enforced', lim.quotaMb === 200);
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
