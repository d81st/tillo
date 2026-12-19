// Сверка переноса «Аудита» в modules/audit (учебник, глава 12): адрес /api/audit (до) и rpc.audit.list (после).
// Журнал только читается: список, отбор по разделу, поиск, раскрытая запись; на телефоне — карточка записи.
export default async function audit({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'owner' });
    await page.goto(`${base}/audit`);
    await page.locator('table').first().waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd1-list');

    // Второй «чип» раздела (первый — «Все»)
    await page.locator('[data-slot="toggle-group-item"], [role="radio"]').nth(1).click();
    await settle(page, 1500);
    await shot(page, side, 'd2-entity');
    await page.locator('[data-slot="toggle-group-item"], [role="radio"]').first().click();
    await settle(page, 1000);

    await page.getByPlaceholder('Поиск по действию или причине').fill('смен');
    await settle(page, 1500);
    await shot(page, side, 'd3-search');
    await page.getByPlaceholder('Поиск по действию или причине').fill('');
    await settle(page, 1500);

    // Раскрыть первую запись: было и стало
    await page.locator('tbody tr').first().click();
    await settle(page, 800);
    await shot(page, side, 'd4-expand');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'owner' });
    await page.goto(`${base}/audit`);
    await settle(page, 2000);
    await shot(page, side, 'm1-list');
    await page.locator('main button[type="button"]').filter({ hasText: /·/ }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 800);
    await shot(page, side, 'm2-entry');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
