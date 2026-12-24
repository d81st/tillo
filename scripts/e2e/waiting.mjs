// Сквозная проверка ожидания (учебник, глава 73): что видит человек, пока сервер молчит. Не «подождать секунду», а «ворота»: ответ придержан,
// пока проверка не посмотрит на экран. Быстрые ответы, наоборот, не должны показывать ничего.
//   BASE=http://localhost:3100 node scripts/e2e/waiting.mjs        SHOTS=/папка — снимки каждого знака
// Нужны: запущенный сервер с проверочной базой, Playwright (PLAYWRIGHT_DIR).
import { createRequire } from 'node:module';
import { setup } from './setup.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const BASE = process.env.BASE ?? 'http://localhost:3100';
const s = await setup({ base: BASE, rootPass: process.env.ROOT_PASS ?? 'root-password-1' });
const browser = await chromium.launch();
let failed = 0;
const check = (what, ok, more = '') => {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${what}${ok ? '' : ` ${more}`}`);
};

const open = async (opts = {}) => {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU', timezoneId: 'Asia/Tashkent', serviceWorkers: 'block', ...opts })).newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => check('страница без ошибок', false, e.message));
  return p;
};
const login = async (p) => {
  await p.goto(`${BASE}/login`);
  await p.fill('input[autocomplete="username"]', s.admUser);
  await p.fill('input[type=password]', s.admPass);
  await p.keyboard.press('Enter');
  await p.getByText('Требует внимания').first().waitFor();
};
/** Придержать ответы: seen() — сколько запросов ждёт, open() — выпустить */
async function gate(p, url) {
  let release;
  let seen = 0;
  const wait = new Promise((r) => (release = r));
  await p.route(url, async (route) => {
    seen++;
    await wait;
    await route.continue().catch(() => {});
  });
  return { seen: () => seen, open: async () => { release(); await p.unroute(url); } };
}
let shots = 0;
const shot = async (p) => process.env.SHOTS && (await p.screenshot({ path: `${process.env.SHOTS}/wait-${++shots}.png` }));

/* ---------- Пока едет код сайта ---------- */
{
  const p = await open();
  await p.addInitScript(() => localStorage.setItem('tillo.theme', 'light'));
  const code = await gate(p, /assets\/index.*\.js/);
  await p.goto(`${BASE}/login`, { waitUntil: 'commit' });
  await p.locator('#start').waitFor();
  await p.waitForTimeout(500);
  check('код ещё едет: виден знак, а не пустой экран', await p.locator('.start-sign').isVisible());
  // Тема — с первого кадра: раньше при светлой сайт открывался тёмным
  const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('светлая тема — с первого кадра', Number(/\d+/.exec(bg)[0]) > 200, bg);
  await shot(p);
  await code.open();
  await p.locator('input[type=password]').waitFor();
  check('приложение открылось — знак убран', (await p.locator('#start').count()) === 0);
  await p.context().close();
}

const p = await open();
await login(p);

/* ---------- Быстрое — без мигания ---------- */
await p.evaluate(() => {
  window.signs = 0;
  new MutationObserver(() => (window.signs += document.querySelectorAll('.is-busy, .site-line, [data-slot=busy][aria-busy]').length)).observe(document.body, { subtree: true, childList: true, attributes: true });
});
await p.locator('a[href="/reports"]').first().click();
await p.getByText('Средний чек').first().waitFor();
await p.locator('main').getByText('Вчера', { exact: true }).first().click();
await p.waitForTimeout(600);
const signs = await p.evaluate(() => window.signs);
check('сервер отвечает быстро — ничего не мелькнуло', signs === 0, `знаков: ${signs}`);

/* ---------- Другой период: прежние числа бледные ---------- */
{
  const g = await gate(p, /rpc\/reports\//);
  await p.locator('main').getByText('7 дней', { exact: true }).first().click();
  await p.getByText('Обновляю…').waitFor();
  const dim = await p.locator('[data-slot=busy] > div').first().evaluate((e) => new Promise((r) => setTimeout(() => r(Number(getComputedStyle(e).opacity)), 300)));
  check('сменили период: прежние числа бледные, сверху «Обновляю…»', dim < 0.6, `непрозрачность ${dim}`);
  await shot(p);
  await g.open();
  await p.getByText('Обновляю…').waitFor({ state: 'detached' });
  check('ответ пришёл — знак убран', true);
}
{
  // Ответа нет вовсе: чужие числа под новым заголовком не остаются
  await p.route(/rpc\/reports\//, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"json":{"message":"сбой","data":{"error":"Сбой сервера"}}}' }));
  await p.locator('main').getByText('Этот месяц', { exact: true }).first().click();
  await p.getByRole('button', { name: 'Повторить' }).waitFor();
  check('период не загрузился: прежних чисел нет, есть «Повторить»', (await p.getByText('Средний чек').count()) === 0);
  await p.unroute(/rpc\/reports\//);
}

/* ---------- Кнопка ---------- */
await p.goto(`${BASE}/`);
await p.getByRole('button', { name: 'Открыть смену' }).first().click();
await p.locator('[role=dialog] input').first().fill('0');
{
  const g = await gate(p, /rpc\/shifts\/open$/);
  const b = p.locator('[role=dialog]').getByRole('button', { name: 'Открыть смену' }).last();
  const width = (await b.boundingBox()).width;
  await b.click();
  await b.and(p.locator('.is-busy')).waitFor();
  check('кнопка: линия по нижнему краю, ширина та же', Math.abs((await b.boundingBox()).width - width) < 0.5);
  await p.locator('.site-line').waitFor();
  check('сервер записывает — полоса сверху', true);
  await b.click({ force: true }).catch(() => {});
  await p.keyboard.press('Enter');
  check('второй раз не нажать: запрос один', g.seen() === 1, `запросов ${g.seen()}`);
  await shot(p);
  await p.getByText('Сервер отвечает дольше обычного').waitFor();
  check('дольше пяти секунд — словами', true);
  await shot(p);
  await g.open();
  await p.locator('[role=dialog]').waitFor({ state: 'detached' });
  await p.locator('.site-line').waitFor({ state: 'detached' });
}
/* Пока человек думает в окне подтверждения, кнопка под ним не «работает», а фокус потом возвращается на неё */
await p.goto(`${BASE}/bar`);
await p.locator('main button').filter({ hasText: 'Cola' }).first().click();
await p.getByRole('button', { name: /^Корзина/ }).click();
await p.locator('[role=dialog]').getByRole('button', { name: /^Продать/ }).click();
await p.getByText('записана').first().waitFor();
const trash = p.getByRole('button', { name: 'Удалить продажу' }).first();
await trash.click();
await p.locator('[role=alertdialog]').waitFor();
await p.waitForTimeout(500);
check('открыто подтверждение — кнопка под ним не «занята»', (await p.locator('.is-busy').count()) === 0);
await p.keyboard.press('Escape');
await p.locator('[role=alertdialog]').waitFor({ state: 'detached' });
await p.waitForTimeout(200);
check('отказались — фокус снова на кнопке', (await p.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Удалить продажу');

/* ---------- Открывается страница ---------- */
{
  const g = await gate(p, /assets\/audit\.page.*\.js/);
  await p.locator('a[href="/audit"]').first().click();
  await p.locator('.site-line').waitFor();
  check('страница открывается — полоса сверху', true);
  await shot(p);
  await g.open();
  await p.getByText('Открытие смены').first().waitFor();
}

/* ---------- Весь сайт ---------- */
{
  const g = await gate(p, /rpc\/auth\/logout/);
  await p.goto(`${BASE}/settings?tab=account`);
  await p.getByRole('button', { name: /^Выйти/ }).last().click();
  const sure = p.locator('[role=alertdialog]').getByRole('button', { name: /Выйти/ });
  if (await sure.waitFor({ timeout: 1500 }).then(() => true, () => false)) await sure.click();
  await p.getByText('Выхожу…').waitFor();
  check('выход — вуаль на весь сайт', true);
  await shot(p);
  await g.open();
  await p.locator('input[autocomplete="username"]').waitFor();
  await p.getByText('Выхожу…').waitFor({ state: 'detached' });
  check('вышли — вуаль убрана', true);
}

await browser.close();
process.exit(failed ? 1 : 0);
