// Сквозная проверка дня с телефона (учебник, глава 71): официант и повар, мастер, владелец — каждый со своего маленького экрана, касаниями.
// После каждого шага — экран и открытое окно: ничего не ушло за край, кнопка не мельче пальца и ничем не закрыта, при открытой клавиатуре поле видно.
//   BASE=http://localhost:3100 node scripts/e2e/phone-day.mjs
// Кассир с телефона — PHONE=1 node scripts/e2e/cashier-day.mjs. Нужны: запущенный сервер с проверочной базой, Playwright (PLAYWRIGHT_DIR).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const BASE = process.env.BASE ?? 'http://localhost:3100';
const SHOTS = process.env.SHOTS ?? '/tmp';
const tag = Date.now().toString(36).slice(-5);
const PASS = 'day-pass-1';
/** Недорогой Android — самый тесный экран из ходовых */
const SMALL = { viewport: { width: 360, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'ru-RU', timezoneId: 'Asia/Tashkent' };

const fn = async (path, input, token) => {
  const r = await fetch(`${BASE}/api/rpc/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ json: input ?? {} }) });
  const data = await r.json().catch(() => ({}));
  if (r.status >= 300) throw new Error(`${path} → ${r.status} ${JSON.stringify(data.json?.data ?? data)}`);
  return data.json;
};
const enter = async (username, password) => (await fn('auth/login', { username, password })).token;
const browser = await chromium.launch();
const found = [];

/** Что не так на экране: окно сверху, а если его нет — страница и нижнее меню */
const layout = () => {
  const W = innerWidth;
  const bad = [];
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.getAttribute('placeholder') || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  if (document.documentElement.scrollWidth > W + 1) bad.push(`страница шире экрана: ${document.documentElement.scrollWidth}`);
  const top = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].filter((e) => e.getBoundingClientRect().height).pop();
  const inScroller = (e) => {
    for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowX) && x.scrollWidth > x.clientWidth + 1) return true;
    return false;
  };
  /** Видимая доля высоты: предок мог сжаться и срезать кнопку */
  const seenPart = (e, c) => {
    let [t, b] = [c.top, c.bottom];
    for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) {
      // Прокручиваемое — не срезает, если само не сжато ниже кнопки (переключатель в полоску)
      if (/auto|scroll/.test(getComputedStyle(x).overflowY)) return x.clientHeight < c.height * 0.7 ? x.clientHeight / c.height : (b - t) / c.height;
      if (!/hidden|clip/.test(getComputedStyle(x).overflowY)) continue;
      const r = x.getBoundingClientRect();
      [t, b] = [Math.max(t, r.top), Math.min(b, r.bottom)];
    }
    return Math.max(0, b - t) / c.height;
  };
  for (const e of (top ?? document).querySelectorAll('button, a[href], input, select, textarea')) {
    let c = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    if (c.width < 2 || c.height < 2 || st.visibility === 'hidden' || st.opacity === '0' || e.disabled || e.closest('[data-sonner-toaster], [aria-hidden=true]')) continue;
    if ((c.right > W + 1 || c.left < -1) && !inScroller(e)) bad.push(`за краем: ${name(e)}`);
    // Переключатель меньше пальца, но нажимается вместе с подписью
    if (e.matches('button, a') && e.getAttribute('role') !== 'switch' && (c.height < 32 || c.width < 28)) bad.push(`мелко ${Math.round(c.width)}×${Math.round(c.height)}: ${name(e)}`);
    if (seenPart(e, c) < 0.7) bad.push(`срезано: ${name(e)}`);
    e.scrollIntoView({ block: 'center', inline: 'center' });
    c = e.getBoundingClientRect();
    const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    if (hit && !e.contains(hit) && !hit.contains(e) && !hit.closest('[data-sonner-toaster]')) bad.push(`закрыто «${name(hit)}»: ${name(e)}`);
  }
  scrollTo(0, 0);
  return [...new Set(bad)];
};

async function person(username, who) {
  const p = await (await browser.newContext(SMALL)).newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => found.push(`${who}: ошибка на странице — ${e.message}`));
  await p.goto(`${BASE}/login`);
  await p.fill('input[autocomplete="username"]', username);
  await p.fill('input[type=password]', PASS);
  await p.keyboard.press('Enter');
  await p.locator('main').waitFor();
  let n = 0;
  const btn = (name) => p.getByRole('button', { name });
  const sheet = () => p.locator('[role=dialog]').last();
  /** Окно открылось и доехало — смотрим раскладку и снимаем экран */
  const look = async (what) => {
    await p.waitForTimeout(450);
    await p.screenshot({ path: `${SHOTS}/phone-${who}-${++n}.png` });
    for (const x of await p.evaluate(layout)) found.push(`${who}, ${what}: ${x}`);
  };
  /** Клавиатура съела пол-экрана: поле, в которое пишут, и главная кнопка окна видны. К полю браузер телефона прокручивает сам — здесь за него */
  const keyboard = async (input, what, main) => {
    await input.tap();
    await p.setViewportSize({ width: 360, height: 340 });
    await p.waitForTimeout(350);
    await input.scrollIntoViewIfNeeded();
    const seen = await input.evaluate((e) => {
      const c = e.getBoundingClientRect();
      const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
      return c.top >= 0 && c.bottom <= innerHeight && !!hit && (e === hit || e.contains(hit) || hit.contains(e));
    });
    await p.screenshot({ path: `${SHOTS}/phone-${who}-${++n}-kb.png` });
    if (!seen) found.push(`${who}, ${what}: клавиатура закрыла поле`);
    const c = await main.boundingBox();
    if (!c || c.y < 0 || c.y + c.height > 340) found.push(`${who}, ${what}: клавиатура закрыла главную кнопку`);
    await p.setViewportSize(SMALL.viewport);
  };
  return { p, btn, sheet, look, keyboard, go: (path) => p.goto(BASE + path), toast: (t) => p.locator('[data-sonner-toast]').filter({ hasText: t }).first().waitFor() };
}

const root = await enter('root', process.env.ROOT_PASS ?? 'root-password-1');
async function business(name, industry, modules, people) {
  const user = `p${tag}${industry[0]}`;
  const biz = await fn('platform/createBusiness', { name: `${name} ${tag}`, ownerUsername: user, ownerFullName: 'Хозяин', industry }, root);
  await fn('platform/billing/setAccess', { businessId: biz.id, free: true }, root);
  await fn('auth/changePassword', { currentPassword: biz.owner.tempPassword, newPassword: PASS }, await enter(user, biz.owner.tempPassword));
  const own = await enter(user, PASS);
  await fn('settings/onboarding', { name: `${name} ${tag}`, modules }, own);
  for (const [suffix, fullName, role, more] of people) await fn('users/create', { username: user + suffix, password: PASS, fullName, role, ...more }, own);
  return { user, own };
}

const DAYS = {
  async Кафе() {
    const { user, own } = await business('Чайхана', 'cafe', ['bar', 'shifts', 'debts', 'cafe'], [['-w', 'Официант Дилшод', 'waiter'], ['-c', 'Повар', 'cook'], ['-a', 'Старшая', 'admin']]);
    for (const [name, price] of [['Лагман', 40_000], ['Плов', 45_000], ['Чай зелёный с лимоном и мятой', 12_000]]) await fn('products/save', { name, price, category: price > 20_000 ? 'Горячее' : 'Напитки', costPrice: 0, trackStock: false }, own);
    for (let i = 1; i <= 8; i++) await fn('cafe/tables/save', { name: `Стол ${i}` }, own);
    await fn('cafe/settings/save', { servicePct: 10 }, own);
    await fn('shifts/open', { cashStart: 0 }, await enter(`${user}-a`, PASS));
    const w = await person(`${user}-w`, 'официант');
    const c = await person(`${user}-c`, 'повар');
    await w.p.getByText('Стол 8').waitFor();
    await w.look('зал');
    await w.p.getByText('Стол 1').first().tap();
    await w.look('новый заказ');
    await w.btn('Добавить блюда').tap();
    await w.sheet().getByText('Лагман').first().waitFor();
    await w.look('меню');
    // Связь медленная, а официант — нет: ни одно касание не теряется, и «На кухню» ждёт тех, что ещё в пути (учебник, глава 72)
    let sent = 0;
    await w.p.route(/cafe\/orders\/addItem/, async (r) => {
      sent++;
      await new Promise((ok) => setTimeout(ok, 700));
      await r.continue();
    });
    for (let i = 0; i < 5; i++) await w.sheet().getByText('Лагман').first().tap();
    await w.sheet().getByText('Чай зелёный').first().tap();
    const onTile = (await w.sheet().locator('button').filter({ hasText: 'Лагман' }).first().innerText()).trim().split('\n').pop();
    if (onTile !== '5') found.push(`официант, меню: нажали 5 раз, на плитке «${onTile}»`);
    await w.look('меню с выбранным');
    await w.btn('Готово').tap();
    await w.p.getByText('233 200').first().waitFor();
    if (sent > 3) found.push(`официант: шесть касаний — запросов ${sent}, накопленное должно уходить одним`);
    await w.btn('Больше «Лагман»').tap();
    await w.btn('Меньше «Лагман»').tap();
    await w.btn('Меньше «Лагман»').tap();
    await w.p.getByText('189 200').first().waitFor();
    await w.look('заказ собран');
    await w.btn(/^На кухню/).last().tap();
    // Повар видит заказ сам, без обновления страницы
    await c.p.getByText('Лагман').first().waitFor();
    await c.look('кухня');
    for (let i = 0; i < 2; i++) {
      await c.btn('Готово').first().tap();
      await c.p.getByText('ждёт официанта').nth(i).waitFor();
    }
    await c.look('всё готово');
    await w.btn('Подано').first().waitFor();
    await w.look('блюда готовы');
    await w.btn('Подано').first().tap();
    await w.btn('Подано').first().tap();
    await w.btn('Подано').first().waitFor({ state: 'detached' });
    await w.look('всё подано');
    const a = await person(`${user}-a`, 'кассир кафе');
    await a.go('/cafe');
    await a.p.getByText('Стол 1').first().tap();
    await a.btn(/^Счёт/).last().tap();
    await a.look('оплата счёта');
    await a.keyboard(a.sheet().locator('input:visible').first(), 'оплата счёта', a.btn(/^Принять/).last());
    await a.btn(/^Принять/).last().tap();
    await a.toast('189 200');
  },
  async Салон() {
    const { user, own } = await business('Салон', 'salon', ['bar', 'shifts', 'debts', 'salon'], [['-m', 'Азиза', 'master', { isMaster: true, commissionPct: 40 }], ['-a', 'Старшая', 'admin']]);
    for (const [name, price] of [['Стрижка', 50_000], ['Окрашивание в один тон', 250_000], ['Укладка', 60_000]]) await fn('salon/services/save', { name, price, durationMin: 30 }, own);
    await fn('shifts/open', { cashStart: 0 }, await enter(`${user}-a`, PASS));
    const m = await person(`${user}-m`, 'мастер');
    await m.btn('Записать').first().waitFor();
    await m.look('записи');
    await m.btn('Записать').first().tap();
    await m.look('новая запись');
    await m.keyboard(m.sheet().getByPlaceholder('Имя или телефон'), 'новая запись', m.btn('Записать').last());
    await m.p.keyboard.press('Escape');
    await m.btn('В очередь').first().tap();
    await m.sheet().getByText('Стрижка').first().tap();
    await m.look('в очередь');
    await m.btn('В очередь').last().tap();
    await m.p.locator('main').getByText('Стрижка').first().tap();
    await m.look('визит');
    await m.btn('Начать').last().tap();
    await m.look('визит идёт');
    await m.btn('Закончил').last().tap();
    await m.look('визит закончен');
  },
  async Владелец() {
    const { user, own } = await business('Клуб', 'game_club', ['bar', 'shifts', 'debts', 'expenses', 'stations'], [['-a', 'Старшая', 'admin']]);
    for (let i = 1; i <= 6; i++) await fn('club/stations/save', { name: `PlayStation ${i}`, zone: 'VIP', hourlyRate: 60_000 }, own);
    const cola = await fn('products/save', { name: 'Кола', price: 10_000, category: '', costPrice: 6_000, stockQty: 50, trackStock: true }, own);
    const adm = await enter(`${user}-a`, PASS);
    await fn('shifts/open', { cashStart: 100_000 }, adm);
    for (let i = 0; i < 6; i++) await fn('sales/create', { items: [{ productId: cola.id, qty: i + 1 }], settlement: { payments: [{ method: i % 2 ? 'card' : 'cash', amount: 10_000 * (i + 1) }] } }, adm);
    const o = await person(user, 'владелец');
    await o.p.getByRole('tab', { name: /^Важное/ }).waitFor();
    await o.look('пульт');
    for (const t of [/^Важное/, /^Сегодня/]) {
      await o.p.getByRole('tab', { name: t }).tap();
      await o.look(`пульт ${t.source.slice(1)}`);
    }
    for (const path of ['reports', 'shift', 'history', 'bar', 'staff', 'expenses', 'audit', 'customers', 'settings']) {
      await o.go(`/${path}`);
      await o.p.waitForTimeout(700);
      await o.look(path);
    }
  },
};

let failed = 0;
await Promise.all(
  Object.entries(DAYS).map(async ([name, day]) => {
    try {
      await day();
      console.log(`✓ ${name}: день прошёл`);
    } catch (e) {
      failed++;
      console.log(`✗ ${name}: ${String(e.message).split('\n').slice(0, 4).join(' / ')}`);
    }
  }),
);
await browser.close();
for (const x of [...new Set(found)]) console.log(`  · ${x}`);
process.exit(failed || found.length ? 1 : 0);
