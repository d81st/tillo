// Сквозная проверка глазами новичка (учебник, глава 64): регистрация → шаги «С чего начать» → первая оплата — в салоне, магазине, кафе и
// гостинице, настоящими нажатиями. Смену кассир «забывает»: открывает её кнопкой из уведомления, не теряя чек.
//   BASE=http://localhost:3100 DB=postgresql://postgres:postgres@localhost:5432/gameclub_test node scripts/e2e/newcomer.mjs
// Нужны: запущенный сервер с проверочной базой, Playwright (PLAYWRIGHT_DIR), psql (открыть регистрацию). За сутки сервер пускает 10 регистраций.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const BASE = process.env.BASE ?? 'http://localhost:3100';
const DB = process.env.DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';
const SHOTS = process.env.SHOTS ?? '/tmp';
execFileSync('psql', [DB, '-qc', 'INSERT INTO platform_settings (id, signup_open) VALUES (1, true) ON CONFLICT (id) DO UPDATE SET signup_open = true']);

const tag = Date.now().toString(36).slice(-5);
const browser = await chromium.launch();
const open = async () => {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' })).newPage();
  p.setDefaultTimeout(8000);
  const btn = (name) => p.getByRole('button', { name });
  const sheet = () => p.locator('[role=dialog]').last();
  const fill = (n, v) => sheet().locator('input:visible').nth(n).fill(v);
  /** Сохранили — окно закрылось — уходим: полная загрузка страницы раньше ответа оборвала бы запрос */
  const go = async (path) => {
    await p.locator('[role=dialog]').first().waitFor({ state: 'detached' });
    await p.goto(BASE + path);
  };
  return { p, btn, sheet, fill, go };
};
const text = async (l) => (await l.innerText()).replace(/\s+/g, ' ');

const TRADES = {
  Салон: {
    industry: 'Салон / парикмахерская',
    async owner({ p, btn, fill, go }, user) {
      await btn('Добавить услуги').click();
      await btn('Добавить услугу').first().click();
      await fill(0, 'Стрижка');
      await fill(2, '50000');
      await btn('Добавить').last().click();
      await go('/staff');
      await btn('Сотрудник').first().click();
      await fill(0, 'Азиза');
      await fill(1, `${user}-m`);
      await fill(2, 'pass-1234');
      await p.locator('[role=dialog] select').first().selectOption({ label: 'Мастер' });
      await btn('Добавить').last().click();
      await p.getByText('Азиза').first().waitFor();
    },
    async sell({ p, btn, sheet, go }) {
      await go('/salon');
      await btn('В очередь').first().click();
      await sheet().getByText('Стрижка').first().click();
      await btn('В очередь').last().click();
      await p.getByText('к любому мастеру').first().click();
      await sheet().locator('select').first().selectOption({ label: 'Азиза' });
      await btn('Начать').last().click();
      await btn(/^Оплата/).last().click();
      return /^Принять/;
    },
  },
  // Парикмахер работает один: второго входа нет, мастер и кассир — он сам
  'Салон, один человек': {
    industry: 'Салон / парикмахерская',
    solo: true,
    async owner({ p, btn, fill, go }) {
      await btn('Я работаю один').click();
      await p.getByText('Я сам работаю за кассой').click();
      await p.getByText('Теперь вы можете открыть смену').waitFor();
      await go('/settings?tab=services');
      await btn('Добавить услугу').first().click();
      await fill(0, 'Стрижка');
      await fill(2, '50000');
      await btn('Добавить').last().click();
      await go('/staff');
      await p.locator('main').getByText('Хозяин').first().click();
      await p.locator('[role=dialog]').getByText('Работает мастером').click();
      await btn('Сохранить').last().click();
      await p.getByText('Сотрудник сохранён').waitFor();
    },
    async sell({ p, btn, sheet, go }) {
      await go('/salon');
      await btn('В очередь').first().click();
      await sheet().getByText('Стрижка').first().click();
      await btn('В очередь').last().click();
      await p.getByText('к любому мастеру').first().click();
      await sheet().locator('select').first().selectOption({ label: 'Хозяин' });
      await btn('Начать').last().click();
      await btn(/^Оплата/).last().click();
      return /^Принять/;
    },
  },
  Магазин: {
    industry: 'Магазин',
    async owner({ p, btn, fill }) {
      await btn('Добавить товары').click();
      await btn('Добавить товар').first().click();
      await fill(0, 'Чай');
      await fill(2, '25000');
      await fill(4, '20');
      await btn('Добавить').last().click();
      await p.getByText('остаток 20').first().waitFor();
    },
    async sell({ p, btn, go }) {
      await go('/bar');
      await p.getByText('Чай').first().click();
      await btn(/^Корзина/).last().click();
      return /^Продать/;
    },
  },
  Кафе: {
    industry: 'Кафе / ресторан',
    // Без остатка и без зоны стола — как заполнит человек, который пропускает необязательное
    async owner({ p, btn, fill, go }) {
      await btn('Добавить блюда').click();
      await btn('Добавить товар').first().click();
      await fill(0, 'Лагман');
      await fill(2, '38000');
      await btn('Добавить').last().click();
      await p.getByText('Лагман').first().waitFor();
      await go('/settings?tab=tables');
      await btn('Добавить стол').first().click();
      await fill(0, 'Стол 1');
      await btn('Сохранить').last().click();
      await p.getByText('Стол 1').first().waitFor();
    },
    async sell({ p, btn, sheet, go }) {
      await go('/cafe');
      await p.getByText('Стол 1').first().click();
      await btn('Добавить блюда').click();
      await sheet().getByText('Лагман').first().click();
      await btn('Готово').click();
      await btn(/^На кухню/).last().click();
      await btn(/^Счёт/).last().click();
      return /^Принять/;
    },
  },
  Гостиница: {
    industry: 'Гостиница',
    async owner({ p, btn, fill }) {
      await btn('Добавить номера').click();
      await btn('Номер').first().click();
      await fill(0, '101');
      await fill(3, '300000');
      await btn('Сохранить').last().click();
      await p.getByText('Номер 101').first().waitFor();
    },
    async sell({ btn, fill, go }) {
      await go('/hotel');
      await btn('Заселить').first().click();
      await fill(0, 'Иванов');
      await btn('Заселить').last().click();
      await btn('Выезд').last().click();
      return 'Наличными';
    },
  },
};

const only = process.env.ONLY?.split(',');
let failed = 0;
for (const [name, trade] of Object.entries(TRADES)) {
  if (only && !only.includes(name)) continue;
  let now;
  try {
    const user = `n${tag}${Object.keys(TRADES).indexOf(name)}`;
    const o = (now = await open());
    await o.go('/register');
    for (const [i, v] of [`${name} ${tag}`, 'Хозяин', '901234567', user, 'pass-1234'].entries()) {
      await o.p.locator('form input').nth(i).click();
      await o.p.keyboard.type(v);
    }
    await o.btn('Зарегистрировать').click();
    // Отрасль не выбрана — дальше не пускает
    await o.btn('Дальше').click();
    await o.p.getByText('Выберите, чем вы занимаетесь').waitFor();
    await o.p.locator('button, label').filter({ hasText: trade.industry }).last().click();
    await o.btn('Дальше').click();
    await o.btn('Начать работу').click();
    await o.p.getByText('С чего начать').waitFor();
    await trade.owner(o, user);
    if (!trade.solo) {
      await o.go('/staff');
      await o.btn('Сотрудник').first().click();
      await o.fill(0, 'Кассир');
      await o.fill(1, `${user}-k`);
      await o.fill(2, 'pass-1234');
      await o.btn('Добавить').last().click();
      await o.p.getByText(`${user}-k`).first().waitFor();
    }
    await o.go('/');
    await o.p.getByText('До первой оплаты — 1 шаг').waitFor();

    let k = o;
    if (!trade.solo) {
      k = now = await open();
      await k.go('/login');
      await k.p.fill('input[autocomplete="username"]', `${user}-k`);
      await k.p.fill('input[type=password]', 'pass-1234');
      await k.p.keyboard.press('Enter');
    }
    await k.p.getByText('Смена не открыта').first().waitFor();
    const pay = await trade.sell(k);
    await k.btn(pay).last().click();
    await k.p.locator('[data-sonner-toast]').getByText('Открыть смену').click();
    await k.p.getByText('Наличные в кассе на начало').waitFor();
    await k.fill(0, '0');
    await k.btn('Открыть смену').last().click();
    await k.p.getByText('Наличные в кассе на начало').waitFor({ state: 'detached' });
    await k.btn(pay).last().click();
    await k.p.locator('[role=dialog]').first().waitFor({ state: 'detached' });

    now = o;
    await o.go('/');
    await o.p.getByText('Деньги сегодня').first().waitFor();
    const board = await text(o.p.locator('main'));
    if (/С чего начать/i.test(board)) throw new Error('после первой оплаты блок «С чего начать» остался');
    if (!/Выручка сегодня [1-9]/i.test(board)) throw new Error(`выручки на пульте нет: ${board.slice(0, 120)}`);
    console.log(`✓ ${name}: от регистрации до первой оплаты`);
  } catch (e) {
    failed++;
    await now?.p.screenshot({ path: `${SHOTS}/newcomer-${name}.png` }).catch(() => {});
    console.log(`✗ ${name}: ${String(e.message).split('\n').slice(0, 3).join(' / ')}`);
  }
}
await browser.close();
process.exit(failed ? 1 : 0);
