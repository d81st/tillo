import { createRequire } from 'node:module';
import { appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const B = process.env.BASE ?? 'http://localhost:4790';
const [out, shotDir] = process.argv.slice(2);
writeFileSync(out, ''); mkdirSync(shotDir, { recursive: true });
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
      if (Math.min(r.height, r.width) < 40) { const k = label(e) + Math.round(r.width) + 'x' + Math.round(r.height); if (!seen.has(k)) { seen.add(k); res.small.push(`${label(e)} ${Math.round(r.width)}x${Math.round(r.height)}`); } }
    }
  }
  return res;
};


const SIZES = [[1366, 768, false], [1920, 1080, false], [1024, 768, true], [768, 1024, true], [390, 844, true]];
const b = await chromium.launch();
for (const [w, h, touch] of SIZES) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: w <= 480, hasTouch: touch });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('JS: ' + e.message.slice(0, 120)));
  await p.goto(B + '/');
  await p.waitForTimeout(1200);
  await p.getByLabel(/Логин/i).fill('admin').catch(async () => { await p.locator('input').first().fill('admin'); });
  await p.locator('input[type="password"]').fill('admin-123');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(2500);
  for (const page of ['Зал', 'Бар', 'Смена', 'Гости', 'История', 'Настройки']) {
    errs.length = 0;
    const btn = p.getByRole('button', { name: page, exact: true }).first();
    if (!(await btn.count())) { appendFileSync(out, JSON.stringify({ w, page, missingNav: true }) + '\n'); continue; }
    await btn.click().catch(() => {});
    await p.waitForTimeout(1200);
    const tabs = await p.locator('[role="tab"]:visible').count();
    const results = [{ tab: '', m: await p.evaluate(measure, (touch ? 480 : 9999)) }];
    for (let i = 0; i < Math.min(tabs, 12); i++) {
      try { await p.locator('[role="tab"]:visible').nth(i).click({ timeout: 1500 }); await p.waitForTimeout(500); results.push({ tab: (await p.locator('[role="tab"]:visible').nth(i).innerText()).trim().slice(0, 20), m: await p.evaluate(measure, (touch ? 480 : 9999)) }); } catch {}
    }
    for (const { tab, m } of results) {
      if (m.hscroll > 1 || m.off.length || m.small.length || m.clip.length || errs.length) {
        appendFileSync(out, JSON.stringify({ w, h, page, tab, ...m, errs: [...errs] }) + '\n');
        if (m.hscroll > 1 || m.off.length) await p.screenshot({ path: `${shotDir}/hall-${w}-${page}-${tab || 'main'}.png` }).catch(() => {});
      }
    }
    appendFileSync(out, JSON.stringify({ w, h, page, ok: true, tabs }) + '\n');
  }
  await ctx.close();
}
await b.close();
