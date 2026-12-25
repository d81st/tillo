// Сквозная проверка рабочего дня (учебник, глава 67) — кафе, салон, магазин, гостиница и клуб, настоящими нажатиями:
// открыл смену → продал → часть записал в долг → долг вернули → возврат или отмена оплаты → сдал кассу с недостачей →
// следующий кассир видит, сколько ему оставили → владелец видит недостачу и принимает смену.
//   BASE=http://localhost:3100 node scripts/e2e/cashier-day.mjs       ONLY=Кафе — одна отрасль, PHONE=1 — с телефона
// Нужны: запущенный сервер с проверочной базой, Playwright (PLAYWRIGHT_DIR). Настройка бизнеса — серверными функциями, день — экраном.
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const BASE = process.env.BASE ?? 'http://localhost:3100';
const SHOTS = process.env.SHOTS ?? '/tmp';
/** PHONE=1 — весь день с телефона */
const PHONE = !!process.env.PHONE;
const tag = Date.now().toString(36).slice(-5);

const fn = async (path, input, token) => {
  const r = await fetch(`${BASE}/api/rpc/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ json: input ?? {} }) });
  const data = await r.json().catch(() => ({}));
  if (r.status >= 300) throw new Error(`${path} → ${r.status} ${JSON.stringify(data.json?.data ?? data)}`);
  return data.json;
};
const enter = async (username, password) => (await fn('auth/login', { username, password })).token;

const browser = await chromium.launch();
const text = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
/** Человек за своим компьютером: вошёл и работает */
async function person(username) {
  const p = await (await browser.newContext({ ...(PHONE ? devices['Pixel 7'] : { viewport: { width: 1280, height: 800 } }), locale: 'ru-RU' })).newPage();
  p.setDefaultTimeout(8000);
  const btn = (name) => p.getByRole('button', { name });
  const sheet = () => p.locator('[role=dialog]').last();
  const go = (path) => p.goto(BASE + path);
  const toast = (t) => p.locator('[data-sonner-toast]').filter({ hasText: t }).first().waitFor();
  /** Поле окна по подписи */
  const field = (label) => sheet().locator('[data-slot=field]').filter({ hasText: label }).last().locator('input, textarea').first();
  const closed = async (what) => {
    await p.getByText(what).waitFor({ state: 'detached' });
  };
  await go('/login');
  await p.fill('input[autocomplete="username"]', username);
  await p.fill('input[type=password]', 'day-pass-1');
  await p.keyboard.press('Enter');
  // На телефоне у клуба и кафе первая вкладка пульта — столы, «Требует внимания» — на «Важном» (с числом на вкладке)
  const important = p.getByRole('tab', { name: /^Важное/ });
  await p.getByText('Требует внимания').or(important).first().waitFor();
  if (await important.count()) await important.click();
  await p.getByText('Требует внимания').first().waitFor();
  /** Действие страницы: на компьютере — кнопка, на телефоне — строка в «Ещё» */
  const action = async (name) => {
    if (!PHONE) return btn(name).first().click();
    await p.locator('main').getByRole('button', { name: 'Ещё' }).first().click();
    await p.getByRole('menuitem', { name }).click();
  };
  return { p, btn, sheet, go, toast, field, closed, action };
}

/** «Смешанно»: картой не дали, наличными — cash, остальное в долг на нового человека */
async function partlyInDebt({ sheet, btn, field, toast }, cash, who) {
  await sheet().getByText('Смешанно', { exact: true }).click();
  // Поля частей появились — иначе сумма уйдёт в чаевые
  await sheet().getByPlaceholder('Имя или телефон').waitFor();
  await field('Наличные').fill(String(cash));
  await sheet().getByPlaceholder('Имя или телефон').fill(who);
  await sheet().getByText('Новый клиент').first().waitFor();
  await btn(/^Принять|^Продать/).last().click();
  await toast('в долг —');
}
/** Возврат одной штуки первой позиции чека */
async function giveBack({ p, btn, sheet, go, toast, action }, money) {
  await go('/bar');
  await action(/^Возврат$/);
  await p.locator('[role=dialog] button').filter({ hasText: 'Чек #' }).first().click();
  await sheet().locator('input:visible').first().fill('1');
  await btn('Не подошёл').click();
  await btn(new RegExp(`^Вернуть ${money}`)).click();
  await toast('отдайте наличные из кассы');
}

/** cash — сколько наличных должно быть в конце дня; считаем на бумаге, а не спрашиваем у программы */
const TRADES = {
  Кафе: {
    modules: ['bar', 'shifts', 'debts', 'expenses', 'cafe'],
    industry: 'cafe',
    async setup(own) {
      await fn('products/save', { name: 'Лагман', price: 40_000, category: '', costPrice: 0, trackStock: false }, own);
      await fn('cafe/tables/save', { name: 'Стол 1' }, own);
      await fn('cafe/settings/save', { servicePct: 10 }, own);
    },
    // 3 × 40 000 + 10% = 132 000: 100 000 сразу, 32 000 в долг и вернули; возврат блюда с обслуживанием — 44 000
    cash: 100_000 + 32_000 - 44_000,
    async day(k) {
      const { p, btn, sheet, go } = k;
      await go('/cafe');
      await p.getByText('Стол 1').first().click();
      await btn('Добавить блюда').click();
      for (let i = 0; i < 3; i++) await sheet().getByText('Лагман').first().click();
      await btn('Готово').click();
      await btn(/^На кухню/).last().click();
      await btn(/^Счёт/).last().click();
      await partlyInDebt(k, 100_000, 'Бахром');
    },
    async after(k) {
      await giveBack(k, '44 000');
    },
  },
  Салон: {
    modules: ['bar', 'shifts', 'debts', 'expenses', 'salon'],
    industry: 'salon',
    noGoods: true,
    async setup(own, tills) {
      await fn('salon/services/save', { name: 'Стрижка', price: 50_000, durationMin: 30 }, own);
      await fn('salon/passes/savePlan', { name: '5 стрижек', visits: 5, price: 200_000 }, own);
      await fn('users/create', { username: `${tills.tag}-m`, password: 'day-pass-1', fullName: 'Азиза', role: 'master', isMaster: true, commissionPct: 40 }, own);
    },
    // 50 000: 30 000 сразу, 20 000 в долг и вернули. Потом оплату отменили целиком и приняли заново — картой.
    // Абонемент за 200 000 вернули наличными; сертификат на 70 000 продали за наличные, а вернули на карту
    cash: 70_000,
    async day(k) {
      const { p, btn, sheet, go } = k;
      await go('/salon');
      await btn('В очередь').first().click();
      await sheet().getByText('Стрижка').first().click();
      await btn('В очередь').last().click();
      await p.getByText('к любому мастеру').first().click();
      await sheet().locator('select').first().selectOption({ label: 'Азиза' });
      await btn('Начать').last().click();
      await btn(/^Оплата/).last().click();
      await partlyInDebt(k, 30_000, 'Малика');
    },
    async after({ p, btn, sheet, go, toast, field }) {
      /** «Проданные»: ⋯ → отменить с возвратом */
      const refund = async (who, sum, how) => {
        await sheet().getByRole('button', { name: who }).click();
        await p.getByRole('menuitem', { name: 'Отменить с возвратом' }).click();
        await sheet().getByText(`${sum.toLocaleString('ru-RU').replace(/\s/g, ' ')} сум`).first().waitFor();
        await sheet().getByText(how).click();
        await field('Причина').fill('Клиент переезжает');
        await p.screenshot({ path: `${SHOTS}/refund-${who}${PHONE ? '-phone' : ''}.png` });
        await btn('Отменить и вернуть').click();
        await toast('отменён, клиенту —');
      };
      await go('/salon');
      await p.locator('main button').filter({ hasText: 'оплачен' }).first().click();
      await btn('Действия с визитом').click();
      await p.getByText('Отменить оплату').first().click();
      await p.locator('[role=alertdialog] input').fill('Клиент платит картой');
      await btn('Отменить оплату').last().click();
      await toast('Верните клиенту 50 000 сум наличными');
      await btn(/^Оплата · 50 000/).last().click();
      await sheet().getByText('Карта', { exact: true }).last().click();
      await btn(/^Принять 50 000/).last().click();
      await toast('50 000 сум принята');
      await go('/salon');
      await btn('Абонементы').click();
      await sheet().getByText('5 стрижек').first().click();
      await sheet().getByPlaceholder('Имя или телефон').fill('Лола');
      await btn('Наличные').click();
      await toast('Абонемент продан');
      await btn('Абонементы').click();
      await sheet().getByText('Проданные').click();
      await sheet().getByText('5 из 5').waitFor();
      await refund('Лола', 200_000, 'Наличными');
      await sheet().getByText('возвращено 200 000 сум').waitFor();
      await p.keyboard.press('Escape');
      await btn('Сертификаты').click();
      await field('Сумма').fill('70000');
      await field('Кому подарок').fill('Мама');
      await btn('Наличные').click();
      await toast('Сертификат продан');
      await btn('Готово').click();
      await btn('Сертификаты').click();
      await sheet().getByText('Проданные').click();
      await refund('Мама', 70_000, 'На карту');
    },
  },
  Магазин: {
    modules: ['bar', 'shifts', 'debts', 'expenses', 'shop'],
    industry: 'shop',
    // 60 товаров: пересчитывать их при сдаче смены программа не заставляет
    async setup(own) {
      await fn('products/save', { name: 'Чай', price: 25_000, category: '', costPrice: 10_000, stockQty: 20, trackStock: true }, own);
      for (let i = 0; i < 60; i++) await fn('products/save', { name: `Товар ${i}`, price: 1_000, category: '', costPrice: 500, stockQty: 5, trackStock: true }, own);
    },
    // 2 × 25 000: 10 000 сразу, 40 000 в долг и вернули; одну пачку принесли назад
    cash: 10_000 + 40_000 - 25_000,
    async day(k) {
      const { p, btn, go } = k;
      await go('/bar');
      for (let i = 0; i < 2; i++) await p.locator('main button').filter({ hasText: 'Чай' }).first().click();
      await btn(/^Корзина/).click();
      await partlyInDebt(k, 10_000, 'Сосед');
    },
    async after(k) {
      await giveBack(k, '25 000');
    },
  },
  Гостиница: {
    modules: ['bar', 'shifts', 'debts', 'expenses', 'hotel'],
    industry: 'hotel',
    async setup(own) {
      await fn('hotel/rooms/create', { name: '101', nightlyRate: 300_000 }, own);
      await fn('products/save', { name: 'Вода', price: 10_000, category: '', costPrice: 3_000, stockQty: 20, trackStock: true }, own);
    },
    noDebt: true,
    // Ночь 300 000 и вода 10 000: предоплата 100 000 наличными. Остаток 210 000 пробили наличными, отменили, дописали воду и приняли картой
    cash: 100_000,
    async day({ p, btn, sheet, go, toast, field }) {
      await go('/hotel');
      await btn('Заселить').first().click();
      await field('Гость').fill('Рустам');
      await btn('Заселить').last().click();
      await toast('заселён');
      await btn('Предоплата').first().click();
      await sheet().locator('input:visible').first().fill('100000');
      await btn('Наличные').last().click();
      await toast('Предоплата принята');
    },
    async after({ p, btn, sheet, go, toast }) {
      await go('/hotel');
      await btn(/Мини-бар/).first().click();
      await sheet().getByText('Вода').first().click();
      await toast('Записано на номер');
      await p.keyboard.press('Escape');
      await btn('Выезд').first().click();
      await btn('Наличными').click();
      await toast('Выезд оплачен');
      await btn('Отменить оплату').first().click();
      await p.locator('[role=alertdialog] input').fill('Платит картой');
      await btn('Отменить оплату').last().click();
      await toast('Верните клиенту 210 000 сум наличными');
      await p.getByText('Выезд не оплачен').waitFor();
      await btn(/Мини-бар/).first().click();
      await sheet().getByText('Вода').last().click();
      await toast('Записано на номер');
      await p.keyboard.press('Escape');
      await btn('Оплата').first().click();
      await btn('Картой').click();
      await p.getByText('Выезд не оплачен').waitFor({ state: 'detached' });
      await p.getByText('Выехали за смену').waitFor();
    },
  },
};

TRADES.Клуб = {
  modules: ['bar', 'shifts', 'debts', 'expenses', 'stations'],
  industry: 'game_club',
  async setup(own) {
    for (const name of ['Стол 1', 'Стол 2']) await fn('club/stations/save', { name, zone: '', hourlyRate: 60_000 }, own);
  },
  noDebt: true,
  noGoods: true,
  // Час за 60 000 пробили наличными, оплату отменили и приняли картой — в кассе пусто
  cash: 0,
  async day({ p, btn, sheet, go }) {
    await go('/stations');
    await btn('Старт').first().click();
    await sheet().getByText('По времени').click();
    await btn('Начать').last().click();
    await p.locator('[role=dialog]').waitFor({ state: 'detached' });
    await btn('Закрыть').first().click();
    await btn(/^Принять 60 000/).click();
    await p.locator('[role=dialog]').waitFor({ state: 'detached' });
  },
  async after({ p, btn, sheet, go, toast }) {
    await go('/history');
    // На телефоне — карточки, на компьютере — таблица
    await p.locator(PHONE ? 'main button:has-text("Стол 1")' : 'main tbody tr').first().click();
    await btn('Отменить оплату').first().click();
    await p.locator('[role=alertdialog] input').fill('Платит картой');
    await btn('Отменить оплату').last().click();
    await toast('Верните клиенту 60 000 сум наличными');
    await btn('Закрыть').first().click();
    await sheet().getByText('Карта', { exact: true }).last().click();
    await btn(/^Принять 60 000/).click();
    await p.locator('[role=dialog]').waitFor({ state: 'detached' });
  },
};

const root = await enter('root', process.env.ROOT_PASS ?? 'root-password-1');
const only = process.env.ONLY?.split(',');
let failed = 0;
const one = async ([name, trade], index) => {
  if (only && !only.includes(name)) return;
  let now;
  const at = [];
  try {
    const user = `d${tag}${index}`;
    const biz = await fn('platform/createBusiness', { name: `${name} ${tag}`, ownerUsername: user, ownerFullName: 'Хозяин', industry: trade.industry }, root);
    await fn('platform/billing/setAccess', { businessId: biz.id, free: true }, root);
    await fn('auth/changePassword', { currentPassword: biz.owner.tempPassword, newPassword: 'day-pass-1' }, await enter(user, biz.owner.tempPassword));
    const own = await enter(user, 'day-pass-1');
    await fn('settings/onboarding', { name: `${name} ${tag}`, modules: trade.modules }, own);
    for (const [suffix, fullName, role] of [['-a', 'Старшая', 'admin'], ['-k', 'Кассир', 'operator']]) await fn('users/create', { username: user + suffix, password: 'day-pass-1', fullName, role }, own);
    await trade.setup(own, { tag: user });

    at.push('день');
    // Кассу ведёт администратор: по умолчанию долги, возвраты и отмены — его права
    const k = (now = await person(`${user}-a`));
    await k.btn('Открыть смену').first().click();
    await k.field('Наличные в кассе').fill('0');
    await k.btn('Открыть смену').last().click();
    await k.closed('Наличные в кассе на начало');
    await trade.day(k);

    if (!trade.noDebt) {
      at.push('долг вернули');
      await k.go('/debtors');
      await k.btn(/^Оплата$/).first().click();
      await k.btn(/^Принять/).last().click();
      await k.toast('Долг закрыт');
    }
    at.push('возврат');
    await trade.after(k);

    at.push('сдача кассы');
    await k.go('/shift');
    await k.btn('Закрыть смену').first().click();
    const due = (n) => `${String(n).replace(/\B(?=(\d{3})+$)/g, ' ')} сум`;
    const sheet = await text(k.sheet());
    if (!sheet.includes(`Наличных должно быть ${due(trade.cash)}`)) throw new Error(`в кассе ждали ${due(trade.cash)}: ${sheet.slice(0, 260)}`);
    const short = trade.cash > 0 ? 500 : 0;
    await k.field('Наличные по факту').fill(String(trade.cash - short));
    if (await k.btn('Всё сходится').count()) await k.btn('Всё сходится').click();
    await k.btn('Сдать смену').last().click();
    await k.toast('Смена сдана');

    at.push('следующий кассир');
    const next = (now = await person(`${user}-k`));
    await next.btn('Открыть смену').first().click();
    await next.p.getByText('Прошлая смена оставила').waitFor();
    await next.btn('Сходится').click();
    await next.btn('Открыть смену').last().click();
    await next.closed('Прошлая смена оставила');
    // Права на возврат у него нет — программа говорит, к кому идти (без товаров возвращать нечего)
    if (!trade.noGoods) {
      await next.go('/bar');
      await next.action(/^Возврат$/);
      await next.p.getByText('Возврат оформляет администратор').waitFor();
    }

    at.push('владелец');
    const boss = (now = await person(user));
    await boss.p.getByText('Сданная смена ждёт подтверждения').waitFor();
    if (short) await boss.p.getByText(`в кассе не хватает ${due(short)}`).waitFor();
    await boss.btn('Проверить').first().click();
    await boss.p.locator('main').getByText('ждёт подтверждения').first().click();
    // На телефоне карточка смены сразу открывает проверку
    if (!PHONE) await boss.btn('Проверить и подтвердить').first().click();
    await boss.btn(/^Подтвердить|^Принять/).last().click();
    await boss.p.locator('main').getByText('подтверждена', { exact: true }).first().waitFor();
    console.log(`✓ ${name}: день кассира, пересменка и проверка владельцем`);
  } catch (e) {
    failed++;
    await now?.p.screenshot({ path: `${SHOTS}/day-${name}.png` }).catch(() => {});
    console.log(`✗ ${name}, ${at.at(-1) ?? 'настройка'}: ${String(e.message).split('\n').slice(0, 4).join(' / ')}`);
  }
};
// Бизнесы друг другу не мешают — идут вместе
await Promise.all(Object.entries(TRADES).map(one));
await browser.close();
process.exit(failed ? 1 : 0);
