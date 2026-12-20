// Сверка двух сборок экрана по шагам: «было» (например, React) и «стало» (Solid). Одни и те же действия мышью
// и клавиатурой на обеих сторонах, на каждом шаге — снимок экрана, разметка раздела и открытого окна, где фокус,
// ошибки страницы. Потом: pixdiff.py (снимки) и domdiff.py (разметка и фокус). Как пользоваться — README.md.
//
//   node scripts/parity/parity.mjs <сценарий.mjs> <папка-итогов>
//
// Стороны: PARITY_OLD (по умолчанию http://localhost:4173) и PARITY_NEW (http://localhost:4174). Вход — по API
// с паролями из PARITY_PASS (JSON, например {"adm":"secret1"}).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const [scenarioPath, OUT] = process.argv.slice(2);
if (!scenarioPath || !OUT) {
  console.error('node scripts/parity/parity.mjs <сценарий.mjs> <папка-итогов>');
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });
const SIDES = { react: process.env.PARITY_OLD ?? 'http://localhost:4173', solid: process.env.PARITY_NEW ?? 'http://localhost:4174' };
const PASS = JSON.parse(process.env.PARITY_PASS ?? '{"owner":"secret1","adm":"secret1","op":"secret1"}');
const browser = await chromium.launch();

/** Разметка раздела без случайных номеров и обёртки острова — для сравнения */
const domOf = (page) =>
  page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return null;
    const clone = main.cloneNode(true);
    clone.querySelectorAll('[data-solid-island],[data-react-part]').forEach((w) => w.replaceWith(...w.childNodes));
    return clone.innerHTML
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/ (id|aria-controls|aria-labelledby|aria-describedby|for)="[^"]*"/g, '')
      .replace(/ data-radix-collection-item=""/g, '')
      .replace(/обновлено [^<]*/g, 'обновлено …');
  });

/** Открытое окно или меню — разметка без номеров и состояний анимации */
const dialogOf = (page) =>
  page.evaluate(() => {
    const d = document.querySelector('[data-slot=sheet]') ?? document.querySelector('[role=menu]');
    if (!d) return null;
    return d.outerHTML
      .replace(/ (id|aria-controls|aria-labelledby|aria-describedby|data-state|data-expanded|data-closed|style)="[^"]*"/g, '')
      .replace(/ data-[a-z-]*=""/g, (m) => (/(data-slot|data-variant)/.test(m) ? m : ''));
  });

const steps = { errors: {} };

/** Открыть сторону: окно нужного размера, тёмная тема, без анимаций, вход сотрудником */
async function open(side, { width = 1440, height = 900, mobile = false, theme = 'dark', user = 'adm' } = {}) {
  const base = SIDES[side];
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce', serviceWorkers: 'block', locale: 'ru-RU', timezoneId: 'Asia/Tashkent' });
  await ctx.addInitScript((t) => localStorage.setItem('tillo.theme', t), theme);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  if (user) {
    // Вход — серверная функция rpc.auth.login (вход в обёртке oRPC); сборка до неё — адрес /api/auth/login.
    // Refresh-cookie остаётся в браузере сверки
    const creds = { username: user, password: PASS[user] };
    let r = await page.request.post(`${base}/api/rpc/auth/login`, { data: { json: creds } });
    if (r.status() === 404) r = await page.request.post(`${base}/api/auth/login`, { data: creds });
    if (!r.ok()) throw new Error(`вход ${user}: ${r.status()}`);
  }
  return { ctx, page, base, errors };
}

/** Шаг: подождать, снять экран, разметку, окно и фокус */
async function shot(page, side, name) {
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(OUT, `${name}.${side}.png`) });
  steps[name] ??= {};
  steps[name][side] = {
    dom: await domOf(page),
    dialog: await dialogOf(page),
    focus: await page.evaluate(() => {
      const a = document.activeElement;
      return a ? `${a.tagName.toLowerCase()}[${a.getAttribute('data-slot') ?? ''}] ${(a.textContent ?? '').trim().slice(0, 40)}` : null;
    }),
  };
}

const settle = (page, ms = 600) => page.waitForTimeout(ms);
const esc = async (page) => {
  await page.keyboard.press('Escape');
  await settle(page, 500);
};

const scenario = (await import(pathToFileURL(path.resolve(scenarioPath)).href)).default;
for (const side of Object.keys(SIDES)) await scenario({ side, open, shot, settle, esc, errors: steps.errors });
fs.writeFileSync(path.join(OUT, 'steps.json'), JSON.stringify(steps));
await browser.close();
console.log('готово:', OUT, 'ошибки страниц:', JSON.stringify(steps.errors));
