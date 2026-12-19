// Сверка переезда отрасли клуба в modules/club (учебник, глава 13): те же экраны до и после переноса файлов.
// Только просмотр и окна без записи: зал и карточки точек, окно старта, история, брони, турниры, настройки клуба
// (точки, план зала, тарифы), пульт с залом, телефон; окно оплаты и карточка идущей сессии. Таймеры «свободен N мин» могут отличаться на минуту.
// Модули «Точки» и «Брони» сценарий включает сам (PARITY_DB — суперпользователь тестовой базы): с выключенным
// модулем обе стороны показывают «Модуль выключен» и совпадают — сверка ничего не проверила бы. Так же — две идущие
// игры, если идущих нет (карточка сессии, пауза, таймеры).
import pg from 'pg';

/** Модули клуба, без которых экран показывает «Модуль выключен» (и сверять нечего), — включить в тестовой базе */
async function ensureModules(list) {
  const db = new pg.Client({ connectionString: process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test' });
  await db.connect();
  for (const m of list) await db.query(`UPDATE business_settings SET modules = array_append(modules, $1) WHERE business_id = 1 AND NOT $1 = ANY(modules)`, [m]);
  await db.end();
}

/**
 * Две идущие игры (одна на паузе) в начале списка точек, если идущих нет: иначе карточка сессии, таймеры и пауза
 * на зале и пульте не попадут в сверку. Время старта — за 40 и 75 минут до запуска сценария.
 */
async function ensureActiveSessions() {
  const db = new pg.Client({ connectionString: process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test' });
  await db.connect();
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM sessions WHERE business_id = 1 AND status = 'active'`);
  if (rows[0].n === 0) {
    const st = await db.query(`SELECT id, hourly_rate FROM stations WHERE business_id = 1 AND is_active ORDER BY sort_order, id LIMIT 2`);
    const adm = await db.query(`SELECT id FROM users WHERE business_id = 1 AND username = 'adm'`);
    const [a, b] = st.rows;
    await db.query(
      `INSERT INTO sessions (business_id, station_id, status, started_at, hourly_rate, opened_by, mode, planned_minutes)
       VALUES (1, $1, 'active', now() - interval '40 minutes', $2, $3, 'time', 60)`,
      [a.id, a.hourly_rate, adm.rows[0].id],
    );
    await db.query(
      `INSERT INTO sessions (business_id, station_id, status, started_at, paused_at, hourly_rate, opened_by, mode)
       VALUES (1, $1, 'active', now() - interval '75 minutes', now() - interval '10 minutes', $2, $3, 'unlimited')`,
      [b.id, b.hourly_rate, adm.rows[0].id],
    );
  }
  await db.end();
}

export default async function club({ side, open, shot, settle, errors }) {
  await ensureModules(['stations', 'bookings']);
  await ensureActiveSessions();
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
    // Окно оплаты идущей игры (счёт с сервера) и карточка сессии с чеками бара
    await page.getByRole('button', { name: 'Закрыть', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd2a-payment');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: /^Открыть сессию/ }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd2c-session');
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
