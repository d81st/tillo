// Сверка переезда отрасли клуба в modules/club (учебник, глава 13): те же экраны до и после переноса файлов.
// Только просмотр и окна без записи: зал и карточки точек, окно старта, история, брони, турниры, настройки клуба
// (точки, план зала, тарифы), пульт с залом, телефон. Таймеры «свободен N мин» могут отличаться на минуту.
// Модули «Точки» и «Брони» сценарий включает сам (PARITY_DB — суперпользователь тестовой базы): с выключенным
// модулем обе стороны показывают «Модуль выключен» и совпадают — сверка ничего не проверила бы.
import pg from 'pg';

/** Модули клуба, без которых экран показывает «Модуль выключен» (и сверять нечего), — включить в тестовой базе */
async function ensureModules(list) {
  const db = new pg.Client({ connectionString: process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test' });
  await db.connect();
  for (const m of list) await db.query(`UPDATE business_settings SET modules = array_append(modules, $1) WHERE business_id = 1 AND NOT $1 = ANY(modules)`, [m]);
  await db.end();
}

export default async function club({ side, open, shot, settle, errors }) {
  await ensureModules(['stations', 'bookings']);
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    const visit = async (path, name, wait = 2500) => {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('main');
      await settle(page, wait);
      await shot(page, side, name);
    };
    await visit('/stations', 'd1-stations');
    await page.getByRole('button', { name: 'Старт' }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1200);
    await shot(page, side, 'd2-start-sheet');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    // Абонементы: проданные и тарифы для продажи
    await page.getByRole('button', { name: 'Абонементы' }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd2b-memberships');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await visit('/history', 'd3-history');
    await visit('/bookings', 'd4-bookings');
    // Окно новой брони и ошибки пустой формы
    await page.getByRole('button', { name: 'Бронь', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1000);
    await shot(page, side, 'd4b-booking-sheet');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await visit('/tournaments', 'd5-tournaments');
    // Карточка турнира: участники, сетка, призы
    await visit('/tournaments?id=1', 'd5b-tournament');
    await visit('/settings?tab=stations', 'd6-settings-stations');
    await visit('/settings?tab=plan', 'd7-settings-plan', 3500);
    await visit('/settings?tab=rates', 'd8-settings-rates');
    await visit('/', 'd9-pult', 3500);
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/stations`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'm1-stations');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
