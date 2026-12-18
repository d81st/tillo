// Пример сценария сверки: пульт на компьютере и на телефоне (так сверялся перенос пульта с React на Solid, 18.12).
// Сценарий получает помощников от parity.mjs и выполняется по разу на каждой стороне.
export default async function pult({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    await page.goto(`${base}/`);
    await page.waitForSelector('main section');
    await settle(page, 3000);
    await shot(page, side, 'd1-pult');
    await page.getByRole('button', { name: 'Объявление', exact: true }).click();
    await settle(page, 600);
    await shot(page, side, 'd2-announce');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/`);
    await settle(page, 3000);
    await shot(page, side, 'm1-main');
    await page.getByRole('tab', { name: /Важное/ }).click();
    await settle(page, 1200);
    await shot(page, side, 'm2-alerts');
    // Стрелки по вкладкам: фокус и выбранная вкладка должны совпасть
    await page.keyboard.press('ArrowLeft');
    await settle(page, 600);
    await shot(page, side, 'm3-arrow');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
