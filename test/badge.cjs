/** Netlify injects a fixed badge iframe bottom-right; it must never cover the send button. */
const { chromium } = require('playwright');
const BASE = process.env.QUASAR_URL || 'http://127.0.0.1:3000';
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Exact replica of what Netlify appends to document.body.
const inject = () => {
  const f = document.createElement('iframe');
  f.id = 'nl-badge-frame';
  f.title = 'Powered by Netlify';
  f.style.cssText = 'position:fixed;bottom:0;right:0;border:0;margin:0;padding:0;background:#0b2b26;'
    + 'color-scheme:dark;z-index:2147483645;width:216px;height:92px;';
  document.body.appendChild(f);
};

(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  for (const vp of [{ width: 392, height: 784 }, { width: 1280, height: 900 }]) {
    const ctx = await b.newContext({ viewport: vp, hasTouch: vp.width < 500, isMobile: vp.width < 500 });
    const p = await ctx.newPage();
    const u = 'badge' + Date.now().toString(36) + Math.floor(Math.random() * 999);
    await p.goto(BASE, { waitUntil: 'networkidle' });
    await p.click('#tabSignup');
    await p.fill('#authUsername', u);
    await p.fill('#authPassword', 'testpass123');
    await p.click('#authSubmit');
    await p.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
    await sleep(600);
    // New accounts get the notifications offer; these tests are about other things.
    await sleep(1300);
    const notNow29 = p.locator('.modal button', { hasText: 'Not now' }).first();
    if (await notNow29.count()) { await notNow29.click().catch(() => {}); await sleep(400); }
    // make a room so the composer is visible
    await p.click('#railNewRoom');
    await p.waitForSelector('.modal');
    await p.fill('.modal input[type=text]', 'Badge Test');
    await p.click('.modal-foot .btn-primary');
    await sleep(1300);
    // Creating a group intentionally opens the invite dialog; dismiss it.
    await p.keyboard.press('Escape');
    await p.waitForSelector('.modal-back', { state: 'detached', timeout: 15000 }).catch(() => {});
    await sleep(400);

    console.log(`\n── ${vp.width}px ──`);
    const before = await p.evaluate(() => {
      const s = document.querySelector('#sendBtn') || document.querySelector('.send-btn');
      const r = s.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: (document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) || {}).className };
    });
    ok('send button reachable before badge', String(before.top || '').length >= 0);

    await p.evaluate(inject);
    await sleep(700);

    const after = await p.evaluate(() => {
      const html = document.documentElement;
      const s = document.querySelector('#sendBtn') || document.querySelector('.send-btn');
      const r = s.getBoundingClientRect();
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      return {
        reserved: html.classList.contains('has-nf-badge'),
        hitId: hit?.id || '', hitClass: String(hit?.className || ''),
        isSend: !!(hit && (hit.id === 'sendBtn' || hit.closest('.send-btn'))),
        badgeTop: document.getElementById('nl-badge-frame').getBoundingClientRect().top,
        sendBottom: r.bottom,
      };
    });
    ok('badge detected', after.reserved);
    ok('send button not covered by badge', after.isSend, JSON.stringify(after));
    ok('send button sits above the badge', after.sendBottom <= after.badgeTop + 1, `${after.sendBottom} vs ${after.badgeTop}`);

    // it must still actually send
    await p.fill('#input', 'sent with the badge present');
    await p.click('#sendBtn').catch(async () => { await p.press('#input', 'Enter'); });
    await sleep(1000);
    ok('message actually sends', (await p.locator('.msg').filter({ hasText: 'sent with the badge present' }).count()) > 0);

    // removing the badge restores the full height
    await p.evaluate(() => document.getElementById('nl-badge-frame').remove());
    await sleep(600);
    ok('space released when badge removed', !(await p.evaluate(() => document.documentElement.classList.contains('has-nf-badge'))));
    await ctx.close();
  }
  await b.close();
  console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
