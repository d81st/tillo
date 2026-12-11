// Пропорции кнопок и полей: что растянуто на всю ширину широкого блока и где в одном ряду кнопки разной высоты.
// Заходит на страницы и вкладки, открывает окна кнопками (и закрывает Esc), снимает найденное с красной рамкой.
//   BASE=http://localhost:3100 node scripts/ui-audit/proportions.mjs <логин> <ширины> <файл .jsonl> <папка снимков>
// Только на пробной базе: кнопки нажимаются по-настоящему (опасные — «Удалить», «Выйти», «Закрыть смену» — пропускаются).
import { createRequire } from 'node:module';
import { appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const B = process.env.BASE ?? 'http://localhost:3100';
const PASS = process.env.PASS ?? 'secret1';
const [user, widthsArg, out, shotDir] = process.argv.slice(2);
const widths = widthsArg.split(',').map(Number);
const ROUTES = (process.env.ROUTES ?? '/,/stations,/bar,/shift,/history,/reports,/customers,/debtors,/expenses,/payroll,/staff,/settings,/audit,/bookings,/tournaments,/salon,/school,/cafe,/kitchen,/waiters,/shop,/delivery,/hotel,/expertise,/stock-count,/businesses').split(',');
const HEIGHT = { 360: 740, 390: 844, 768: 1024, 1024: 768, 1280: 800, 1440: 900, 1920: 1080 };
const DANGER = /удал|выйти|выход|закрыть смену|сдать смену|заблок|сброс|архив|списать|отключ|отвяз|завершить|отменить|погасить|аннул|разлог|сменить пароль|принять смену/i;
writeFileSync(out, '');
mkdirSync(shotDir, { recursive: true });

/** Замер внутри root (страница или окно); помечает найденное data-prop-bad для снимка */
const measure = ({ scope }) => {
  const root = scope === 'dialog' ? [...document.querySelectorAll('[role="dialog"]')].at(-1) : document.querySelector('main') ?? document.body;
  if (!root) return [];
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const text = (e) => (e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const fixed = (e) => {
    for (let p = e; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === 'fixed' && p.getAttribute('role') !== 'dialog') return true;
    return false;
  };
  /** Ширина содержимого ближайшего блочного родителя */
  const box = (e) => {
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.display === 'contents') continue;
      const w = p.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (w > 0) return w;
    }
    return document.documentElement.clientWidth;
  };
  const found = [];
  const mark = (e, kind, info) => {
    e.setAttribute('data-prop-bad', kind);
    const r = e.getBoundingClientRect();
    found.push({ kind, text: text(e), w: Math.round(r.width), h: Math.round(r.height), ...info });
  };
  for (const e of root.querySelectorAll('[data-prop-bad]')) e.removeAttribute('data-prop-bad');

  // 1) Растянутые кнопки: шире 360 и почти во всю ширину блока (на телефоне главная кнопка во всю ширину — это нормально)
  if (innerWidth >= 700) {
    for (const e of root.querySelectorAll('button, a[data-slot="button"], [role="button"]')) {
      if (!vis(e) || fixed(e) || e.closest('[role="tablist"],[role="radiogroup"],[role="group"],table,[data-slot="card"] > button:only-child')) continue;
      const r = e.getBoundingClientRect();
      // Плитка-кнопка (карточка товара, строка списка) — не кнопка действия: в ней несколько строк или крупный блок
      if (r.height > 64 || e.querySelector('div, p, h3, h4')) continue;
      const pw = box(e);
      if (r.width >= 360 && r.width >= pw * 0.85) mark(e, 'wide-button', { parent: Math.round(pw) });
    }
    // 2) Шаговое поле «− число +» и одиночные поля ввода во всю ширину широкого блока
    for (const minus of root.querySelectorAll('button[aria-label="Меньше"]')) {
      const st = minus.parentElement;
      if (!st || !vis(st)) continue;
      const r = st.getBoundingClientRect();
      if (r.width >= 320) mark(st, 'wide-stepper', { parent: Math.round(box(st)) });
    }
    for (const e of root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea')) {
      if (!vis(e) || e.closest('[aria-label="Меньше"]') || e.parentElement?.querySelector('button[aria-label="Меньше"]')) continue;
      const r = e.getBoundingClientRect();
      // Поиск и многострочный текст могут быть широкими; короткое число или сумма во всю ширину 700+ — нет
      const short = e.inputMode === 'numeric' || e.inputMode === 'decimal' || e.type === 'number' || e.type === 'time' || e.type === 'date';
      if (short && r.width >= 420) mark(e, 'wide-short-input', { parent: Math.round(box(e)) });
    }
  }
  // 3) Кнопки одного ряда разной высоты (или очень разной ширины без явной причины)
  const rows = new Set();
  for (const e of root.querySelectorAll('button, a[data-slot="button"]')) if (vis(e) && e.parentElement) rows.add(e.parentElement);
  for (const row of rows) {
    const btns = [...row.children].filter((c) => (c.tagName === 'BUTTON' || c.getAttribute('data-slot') === 'button') && vis(c) && !c.closest('[role="tablist"]'));
    if (btns.length < 2) continue;
    const rects = btns.map((b) => b.getBoundingClientRect());
    const sameLine = rects.every((r) => Math.abs(r.top + r.height / 2 - (rects[0].top + rects[0].height / 2)) < 6);
    if (!sameLine) continue;
    const hs = rects.map((r) => Math.round(r.height));
    if (Math.max(...hs) - Math.min(...hs) > 4) mark(row, 'mixed-height', { heights: hs.join('/'), buttons: btns.map(text).join(' | ') });
  }
  return found;
};

const outline = '[data-prop-bad]{outline:3px solid #ff2d55 !important;outline-offset:2px !important}';
const b = await chromium.launch();
let shot = 0;
for (const w of widths) {
  const mobile = w <= 480;
  const ctx = await b.newContext({ viewport: { width: w, height: HEIGHT[w] ?? 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(B + '/login');
  await p.fill('input[autocomplete="username"]', user);
  await p.fill('input[type="password"]', PASS);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(2000);
  await p.addStyleTag({ content: outline });

  const record = async (route, where, items) => {
    if (!items.length) return;
    const file = `${shotDir}/${String(++shot).padStart(3, '0')}-${w}-${route.replace(/\W+/g, '_') || 'root'}-${where.replace(/[^\wа-яё]+/gi, '_').slice(0, 30)}.png`;
    await p.addStyleTag({ content: outline }).catch(() => {});
    await p.screenshot({ path: file }).catch(() => {});
    for (const it of items) appendFileSync(out, JSON.stringify({ user, w, route, where, ...it, shot: file }) + '\n');
  };

  for (const route of ROUTES) {
    await p.goto(B + route, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    if (new URL(p.url()).pathname !== route) continue; // раздела нет у этого бизнеса — перекинуло на пульт
    const tabCount = await p.locator('main [role="tab"]:visible').count();
    const tabs = tabCount ? [...Array(Math.min(tabCount, 14)).keys()] : [-1];
    for (const ti of tabs) {
      let tabName = 'страница';
      if (ti >= 0) {
        try {
          const t = p.locator('main [role="tab"]:visible').nth(ti);
          tabName = (await t.innerText()).trim().slice(0, 24);
          await t.click({ timeout: 1500 });
          await p.waitForTimeout(600);
        } catch {
          continue;
        }
      }
      await record(route, tabName, await p.evaluate(measure, { scope: 'page' }));
      // Окна: нажимаем кнопки страницы, которые открывают окно
      const labels = await p.$$eval('main button:not([disabled]), main a[data-slot="button"]', (els) =>
        [...new Set(els.filter((e) => e.getBoundingClientRect().width > 0 && !e.closest('[role="tablist"]')).map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ')))].filter(Boolean),
      );
      for (const lab of labels.filter((l) => !DANGER.test(l)).slice(0, 18)) {
        const before = p.url();
        try {
          await p.locator('main').getByRole('button', { name: lab, exact: true }).first().click({ timeout: 1200 });
        } catch {
          continue;
        }
        await p.waitForTimeout(600);
        if (await p.locator('[role="dialog"]').count()) {
          await record(route, `${tabName} › ${lab}`, await p.evaluate(measure, { scope: 'dialog' }));
          await p.keyboard.press('Escape');
          await p.waitForTimeout(350);
          if (await p.locator('[role="dialog"]').count()) await p.keyboard.press('Escape');
          await p.waitForTimeout(250);
        }
        if (p.url() !== before) {
          await p.goto(before, { waitUntil: 'domcontentloaded' });
          await p.waitForTimeout(900);
          if (ti >= 0) await p.locator('main [role="tab"]:visible').nth(ti).click({ timeout: 1500 }).catch(() => {});
          await p.waitForTimeout(400);
        }
      }
    }
  }
  await ctx.close();
}
await b.close();
console.log('снимков:', shot);
