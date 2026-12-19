// Сверка переезда отрасли клуба в modules/club (учебник, глава 13): те же экраны до и после переноса файлов.
// Только просмотр и окна без записи: зал и карточки точек, окно старта, история, брони, турниры, настройки клуба
// (точки, план зала, тарифы), пульт с залом, телефон. Таймеры «свободен N мин» могут отличаться на минуту.
export default async function club({ side, open, shot, settle, errors }) {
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
    await visit('/tournaments', 'd5-tournaments');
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
