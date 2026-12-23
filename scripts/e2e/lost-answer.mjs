// Ответ сервера потерялся (учебник, глава 69): продажа прошла, а касса об этом не узнала. Экран обязан выяснить это сам и не продать дважды.
//   BASE=http://localhost:3100 node scripts/e2e/lost-answer.mjs
// Нужны: запущенный сервер с проверочной базой, Playwright (PLAYWRIGHT_DIR).
import { createRequire } from 'node:module';
import { setup } from './setup.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const BASE = process.env.BASE ?? 'http://localhost:3100';
const s = await setup({ base: BASE });
const fn = async (path, input, token) => (await (await fetch(`${BASE}/api/rpc/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ json: input ?? {} }) })).json()).json;
const adm = (await fn('auth/login', { username: s.admUser, password: s.admPass })).token;
await fn('shifts/open', { cashStart: 0 }, adm);

const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU', serviceWorkers: 'block' })).newPage();
p.setDefaultTimeout(25_000);
await p.goto(`${BASE}/login`);
await p.fill('input[autocomplete="username"]', s.admUser);
await p.fill('input[type=password]', s.admPass);
await p.keyboard.press('Enter');
await p.getByText('Требует внимания').first().waitFor();
const busy = { status: 409, contentType: 'application/json', headers: { 'X-Tillo-Build': 'e2e' }, body: JSON.stringify({ json: { defined: false, code: 'CONFLICT', status: 409, message: 'Прошлое нажатие ещё выполняется', data: { error: 'Прошлое нажатие ещё выполняется', code: 'IDEMPOTENCY_IN_PROGRESS' } } }) };

/** Что происходит с каждым по счёту запросом продажи; presses — сколько раз жмёт кассир */
const CASES = {
  'обрыв связи после продажи': { steps: [async (r) => (await r.fetch(), r.abort())] },
  'прокси ответил 502, а продажа прошла': { steps: [async (r) => (await r.fetch(), r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' }))] },
  'обрыв, а сервер ещё работает над первой попыткой': { steps: [async (r) => (await r.fetch(), r.abort()), (r) => r.fulfill(busy), (r) => r.fulfill(busy)] },
  'не дождались — кассир нажал ещё раз': { presses: 2, steps: [async (r) => (await r.fetch(), r.abort()), ...Array.from({ length: 5 }, () => (r) => r.fulfill(busy))] },
};
let failed = 0;
for (const [name, { steps, presses = 1 }] of Object.entries(CASES)) {
  const before = (await fn('sales/list', {}, adm)).length;
  const keys = new Set();
  let n = 0;
  await p.route('**/api/rpc/sales/create', async (route) => {
    keys.add(route.request().headers()['idempotency-key']);
    await (steps[n++] ?? ((r) => r.continue()))(route);
  });
  try {
    await p.goto(`${BASE}/bar`);
    await p.locator('main button').filter({ hasText: 'Cola' }).first().click();
    await p.getByRole('button', { name: /^Корзина/ }).click();
    for (let i = 0; i < presses; i++) {
      await p.getByRole('button', { name: /^Продать/ }).click();
      if (i < presses - 1) await p.locator('[data-sonner-toast]').filter({ hasText: 'ещё выполняется' }).first().waitFor();
    }
    await p.locator('[data-sonner-toast]').filter({ hasText: 'записана' }).first().waitFor();
    const sold = (await fn('sales/list', {}, adm)).length - before;
    if (sold !== 1) throw new Error(`продаж ${sold}, а нажимали на одну`);
    if (keys.size !== 1) throw new Error(`ключей повтора ${keys.size}: сервер не узнал бы повтор`);
    console.log(`✓ ${name}: продажа одна, запросов ${n}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${name}: ${String(e.message).split('\n')[0]} (запросов ${n})`);
  }
  await p.unroute('**/api/rpc/sales/create');
}
await browser.close();
process.exit(failed ? 1 : 0);
