// Сверка учебного центра (учебник, глава 19): те же экраны до и после переезда в modules/school и перевода на серверные
// функции. Только просмотр и окна без записи: вкладки «Занятия», «Группы», «Ученики», «Должники», «Курсы»,
// «Настройки», окно записи ученика, карточка группы, телефон. Модуль «Учебный центр» сценарий включает сам
// (PARITY_DB — суперпользователь тестовой базы); группы и ученики остаются в бизнесе 1 после тестов API.
import pg from 'pg';

const DB = process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';

async function prepare() {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`UPDATE business_settings SET modules = array_append(modules, 'school') WHERE business_id = 1 AND NOT 'school' = ANY(modules)`);
  await db.end();
}

export default async function school({ side, open, shot, settle, errors }) {
  await prepare();
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    const tab = async (name, file) => {
      // Вкладки — переключатель: роль tab, radio или кнопка — что найдётся
      for (const role of ['tab', 'radio', 'button']) {
        const el = page.getByRole(role, { name, exact: true });
        if (await el.count()) {
          await el.first().click();
          break;
        }
      }
      await settle(page, 1800);
      await shot(page, side, file);
    };
    await page.goto(`${base}/school`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'u1-today');
    await tab('Группы', 'u2-groups');
    // Карточка первой группы: ученики, занятия месяца, деньги
    await page.locator('main button').filter({ hasText: '·' }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1800);
    await shot(page, side, 'u3-group-card');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    // Окно закрывается с анимацией: щелчок по вкладке сразу после него может уйти в закрывающееся окно
    await settle(page, 800);
    await tab('Ученики', 'u4-students');
    await tab('Должники', 'u5-debtors');
    await tab('Курсы', 'u6-courses');
    await tab('Настройки', 'u7-settings');
    // Окно записи ученика
    await page.getByRole('button', { name: 'Ученик', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'u8-enroll');
    await page.keyboard.press('Escape');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/school`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'm1-today');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
