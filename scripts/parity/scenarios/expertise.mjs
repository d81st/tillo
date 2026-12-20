// Сверка автоэкспертизы (учебник, глава 20): те же экраны до и после переезда в modules/expertise и перевода на
// серверные функции. Только просмотр и окна без записи: список дел, окно нового дела, окно экспертов, редактор
// заключения выданного дела (данные, оценка, работы, запчасти, итоги) и нового дела (чего не хватает), телефон.
// Модуль «Автоэкспертиза» сценарий включает сам (PARITY_DB — суперпользователь тестовой базы); дела остаются в
// бизнесе 1 после тестов API. Заключение не скачивается: скачивание — выдача, это запись.
import pg from 'pg';

const DB = process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';

async function prepare() {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`UPDATE business_settings SET modules = array_append(modules, 'expertise') WHERE business_id = 1 AND NOT 'expertise' = ANY(modules)`);
  const ids = (await db.query(`SELECT id, status FROM expertise_cases WHERE business_id = 1 ORDER BY id`)).rows;
  await db.end();
  return { issued: ids.find((c) => c.status === 'issued')?.id, open: ids.find((c) => c.status !== 'issued' && c.status !== 'cancelled')?.id };
}

export default async function expertise({ side, open, shot, settle, errors }) {
  const ids = await prepare();
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    const visit = async (path, name, wait = 3000) => {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('main');
      await settle(page, wait);
      await shot(page, side, name);
    };
    await visit('/expertise', 'x1-cases');
    await page.getByRole('button', { name: 'Дело', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'x2-new-case');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    if (ids.issued) await visit(`/expertise/${ids.issued}`, 'x3-case-issued', 3500);
    if (ids.open) await visit(`/expertise/${ids.open}`, 'x4-case-open', 3500);
    // шаблоны документов (бланк заключения) — в настройках бизнеса, пока модуль включён
    await visit('/settings?tab=business', 'x5-settings', 2500);
    const tpl = page.getByText('Шаблоны документов', { exact: false }).first();
    if (await tpl.count()) {
      await tpl.scrollIntoViewIfNeeded();
      await settle(page, 800);
      await shot(page, side, 'x6-templates');
    }
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/expertise`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'm1-cases');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
