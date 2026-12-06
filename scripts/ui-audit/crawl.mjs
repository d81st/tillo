// Обход страниц: node crawl.mjs <логин> <ширины через запятую> <выходной файл>
import { createRequire } from 'node:module';
import { appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const B = process.env.BASE ?? 'http://localhost:3100';
const [user, widthsArg, out, shotDir] = process.argv.slice(2);
const widths = widthsArg.split(',').map(Number);
const ROUTES = ['/', '/stations', '/bar', '/shift', '/history', '/reports', '/customers', '/debtors', '/expenses', '/payroll', '/staff', '/settings', '/audit', '/bookings', '/tournaments', '/salon', '/school', '/cafe', '/kitchen', '/waiters', '/shop', '/delivery', '/hotel', '/expertise', '/stock-count', '/businesses'];
const HEIGHT = { 360: 740, 390: 844, 768: 1024, 1024: 768, 1440: 900, 1920: 1080 };
writeFileSync(out, '');
mkdirSync(shotDir, { recursive: true });

const measure = (w) => {
  const de = document.documentElement;
  const vw = de.clientWidth;
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'; };
  const label = (e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.getAttribute('aria-label') ? `[${e.getAttribute('aria-label')}]` : ''} «${(e.innerText || e.getAttribute('placeholder') || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 30)}»`;
  const inScroller = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true; } return false; };
  const fixedAncestor = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === 'fixed') return true; return false; };
  const res = { hscroll: de.scrollWidth - vw, off: [], small: [], clip: [] };
  for (const e of document.body.querySelectorAll('*')) {
    if (!vis(e)) continue;
    const r = e.getBoundingClientRect();
    if ((r.right > vw + 1 || r.left < -1) && !inScroller(e) && !fixedAncestor(e) && res.off.length < 4) res.off.push(`${label(e)} right=${Math.round(r.right)}`);
    const cs = getComputedStyle(e);
    if (e.scrollWidth > e.clientWidth + 2 && (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && cs.textOverflow !== 'ellipsis' && (e.innerText || '').trim() && e.clientWidth > 0 && res.clip.length < 4 && !/^(html|body)$/i.test(e.tagName) && e.tagName !== 'CAPTION' && e.children.length === 0) res.clip.push(`${label(e)} ${e.scrollWidth}>${e.clientWidth}`);
  }
  if (w <= 480) {
    const sel = 'button, a[href], [role="button"], [role="tab"], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, textarea, summary';
    const seen = new Set();
    for (const e of document.body.querySelectorAll(sel)) {
      if (!vis(e)) continue;
      const r = e.getBoundingClientRect();
      if (e.tagName === 'A' && getComputedStyle(e).display === 'inline') continue; // ссылка внутри текста
      if (e.closest('[aria-hidden="true"]')) continue;
      const lab = e.closest('label'); if (lab && Math.min(lab.getBoundingClientRect().width, lab.getBoundingClientRect().height) >= 40) continue; // строка-переключатель: нажимается вся
      if (Math.min(r.height, r.width) < 40) { const k = label(e) + Math.round(r.width) + 'x' + Math.round(r.height); if (!seen.has(k)) { seen.add(k); res.small.push(`${label(e)} ${Math.round(r.width)}x${Math.round(r.height)}`); } }
    }
  }
  return res;
};

const b = await chromium.launch();
for (const w of widths) {
  for (const theme of ['dark', 'light']) {
    const mobile = w <= 480;
    const ctx = await b.newContext({ viewport: { width: w, height: HEIGHT[w] }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
    await ctx.addInitScript((t) => { try { localStorage.setItem('tillo.theme', t); } catch {} }, theme);
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push('JS: ' + e.message.slice(0, 120)));
    p.on('response', (r) => { if (r.status() >= 500) errs.push(`HTTP ${r.status()} ${r.url().replace(B, '')}`); });
    await p.goto(B + '/login');
    await p.fill('input[autocomplete="username"]', user);
    await p.fill('input[type="password"]', 'secret1');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(1800);
    const pages = [...ROUTES];
    for (const r of pages) {
      errs.length = 0;
      await p.goto(B + r, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1100);
      const final = new URL(p.url()).pathname;
      const m = await p.evaluate(measure, w);
      // Вкладки страницы (настройки и др.): проходим по каждой
      const tabs = await p.locator('[role="tab"]:visible').count();
      const results = [{ tab: '', m }];
      for (let i = 0; i < Math.min(tabs, 12); i++) {
        try {
          await p.locator('[role="tab"]:visible').nth(i).click({ timeout: 1500 });
          await p.waitForTimeout(500);
          results.push({ tab: (await p.locator('[role="tab"]:visible').nth(i).innerText()).trim().slice(0, 20), m: await p.evaluate(measure, w) });
        } catch { /* вкладка скрылась */ }
      }
      for (const { tab, m } of results) {
        const bad = m.hscroll > 1 || m.off.length || m.small.length || m.clip.length;
        if (bad || errs.length) {
          appendFileSync(out, JSON.stringify({ user, w, theme, route: r, final, tab, ...m, errs: [...errs] }) + '\n');
          if (m.hscroll > 1 || m.off.length) await p.screenshot({ path: `${shotDir}/${user}-${w}-${theme}-${r.replace(/\W+/g, '_')}-${tab || 'main'}.png` }).catch(() => {});
        }
      }
      appendFileSync(out, JSON.stringify({ user, w, theme, route: r, final, ok: true, tabs }) + '\n');
    }
    await ctx.close();
  }
}
await b.close();
