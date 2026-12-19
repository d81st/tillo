// Сверка ПК-зала на сайте (учебник, глава 21): вкладка «ПК-зал» в настройках до и после переезда в modules/pchall и
// перевода экранов на серверные функции. Только просмотр: подключённые кассы, компьютеры, итоги дня, окна прайса и
// лимитов долга. Обмен с самой кассой (/api/club-app) не менялся — его проверяют тесты API и тесты кассы.
// Модуль «ПК-зал» сценарий включает сам (PARITY_DB — суперпользователь тестовой базы); касса и компьютеры остаются
// в бизнесе 1 после тестов API.
import pg from 'pg';

const DB = process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';

async function prepare() {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`UPDATE business_settings SET modules = array_append(modules, 'pchall') WHERE business_id = 1 AND NOT 'pchall' = ANY(modules)`);
  await db.end();
}

export default async function pchall({ side, open, shot, settle, errors }) {
  await prepare();
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'owner' });
    const sheet = async (name, file) => {
      await page.getByRole('button', { name }).first().click();
      await page.getByRole('dialog').waitFor();
      await settle(page, 1800);
      await shot(page, side, file);
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await settle(page, 600);
    };
    await page.goto(`${base}/settings?tab=pchall`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'p1-settings');
    await sheet(/Цены зала/, 'p2-prices');
    await sheet(/Постоплата/, 'p3-credit');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'owner' });
    await page.goto(`${base}/settings?tab=pchall`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'm1-settings');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
