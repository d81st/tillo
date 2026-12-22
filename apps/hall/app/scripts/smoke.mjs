/**
 * Проверка готовой программы «Касса Tillo» на Windows: окно запущено с открытой отладкой WebView2
 * (WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222), рядом работает живой зал на порту 4780.
 * Подключаемся к окну, входим, проходим разделы и настройки, проверяем, что экран ходит к серверу зала
 * и в нём нет ошибок. Снимки — в папку smoke/.
 *   node scripts/smoke.mjs [порт отладки]
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const port = Number(process.argv[2] ?? 9222);
const out = fileURLToPath(new URL('../smoke/', import.meta.url));
mkdirSync(out, { recursive: true });
const shot = (page, name) => page.screenshot({ path: `${out}${name}.png` });

const deadline = Date.now() + 60_000;
let browser;
while (!browser) {
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  } catch (e) {
    if (Date.now() > deadline) throw new Error(`Окно кассы не открыло отладку: ${e.message}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}
// Окно открывается раньше экрана: ждём страницу программы (сначала там about:blank)
let page;
while (!page) {
  page = browser.contexts().flatMap((c) => c.pages()).find((p) => /tauri\.localhost/.test(p.url()));
  if (page) break;
  if (Date.now() > deadline) throw new Error(`Экран программы не открылся: ${browser.contexts().flatMap((c) => c.pages()).map((p) => p.url()).join(', ')}`);
  await new Promise((r) => setTimeout(r, 500));
}
await page.waitForLoadState('domcontentloaded');
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(e.message));
console.log('Окно:', page.url(), await page.title());

// Сервер зала на связи — экран показывает вход (а не «Касса не отвечает»)
await page.locator('input[autocomplete="username"]').waitFor({ timeout: 30_000 });
await shot(page, '01-login');
await page.locator('input[autocomplete="username"]').fill('admin');
await page.locator('input[type="password"]').fill('admin-123');
await page.getByRole('button', { name: 'Войти' }).click();
await page.locator('main button').filter({ hasText: /^ПК 1/ }).first().waitFor({ timeout: 20_000 });
await page.waitForTimeout(1500);
await shot(page, '02-hall');

await page.locator('main button').filter({ hasText: /^ПК 1/ }).first().click();
await page.waitForTimeout(800);
await shot(page, '03-pc');
await page.keyboard.press('Escape');

const nav = (name) => page.locator('nav[aria-label="Разделы"]').getByRole('button', { name, exact: true }).click();
let n = 4;
for (const name of ['Брони', 'Бар', 'Смена', 'Гости', 'История', 'Настройки']) {
  await nav(name);
  await page.waitForTimeout(1000);
  await shot(page, `${String(n++).padStart(2, '0')}-${name}`);
}
// Отчёт смены (X) и история связи; саму печать не нажимаем — диалог Windows остановил бы проверку
await nav('Смена');
await page.getByRole('button', { name: /X-отчёт/ }).click();
await page.getByRole('dialog', { name: 'X-отчёт' }).getByText('ДОЛЖНО БЫТЬ').waitFor({ timeout: 10_000 });
await shot(page, `${String(n++).padStart(2, '0')}-X-отчёт`);
await page.getByRole('button', { name: 'Закрыть' }).click();
await nav('История');
await page.getByRole('button', { name: 'Связь' }).or(page.getByRole('tab', { name: 'Связь' })).first().click();
await page.getByText('Где рвётся чаще').waitFor({ timeout: 10_000 });
await shot(page, `${String(n++).padStart(2, '0')}-Связь`);
await nav('Настройки');
await page.waitForTimeout(800);
for (const tab of ['Тарифы', 'Сайт Tillo', 'Клуб']) {
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await page.waitForTimeout(800);
  await shot(page, `${String(n++).padStart(2, '0')}-настройки-${tab}`);
}

await browser.close().catch(() => {});
if (errors.length) {
  console.error('Ошибки на экране:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('Касса Tillo: вход, зал, разделы и настройки открываются, ошибок нет');
