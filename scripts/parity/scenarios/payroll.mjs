// Сверка переноса «Зарплаты» в modules/payroll (учебник, глава 8): адреса (до) и серверные функции (после).
// Записи (премия, аванс) здесь не делаются: отменённая запись остаётся в истории зачёркнутой, и вторая сторона
// увидела бы её как отличие. Записи проверяют тесты API; здесь — экран, разбор начислений, окна и ошибки ввода,
// прошлый месяц, телефон и карточка «Моя зарплата» у кассира.
export default async function payroll({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'owner' });
    await page.goto(`${base}/payroll`);
    await page.getByText('Начислено', { exact: true }).first().waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd1-list');

    // Меню сотрудника «⋯»: выплата, аванс, премия, штраф, ставки
    await page.locator('button[aria-expanded]').first().click();
    await page.getByRole('menuitem', { name: 'Премия' }).waitFor();
    await settle(page);
    await shot(page, side, 'd2-menu');

    await page.getByRole('menuitem', { name: 'Премия' }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page);
    await shot(page, side, 'd3-bonus-sheet');
    // Без суммы и причины — ошибки под полями
    await page.getByRole('dialog').getByRole('button', { name: 'Записать' }).click();
    await settle(page);
    await shot(page, side, 'd4-bonus-errors');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await page.locator('button[aria-expanded]').first().click();
    await page.getByRole('menuitem', { name: /Ставки/ }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page);
    await shot(page, side, 'd5-rates-sheet');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    // Прошлый месяц — через переключатель месяца
    await page.getByRole('button', { name: 'Прошлый месяц' }).first().click();
    await settle(page, 1500);
    await shot(page, side, 'd6-prev-month');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'owner' });
    await page.goto(`${base}/payroll`);
    await page.getByText('Начислено', { exact: true }).first().waitFor();
    await settle(page, 1500);
    await shot(page, side, 'm1-list');
    // На телефоне строка раскрывается: из чего сложилась зарплата и записи месяца
    await page.locator('button[aria-expanded]').first().click();
    await settle(page, 800);
    await shot(page, side, 'm2-breakdown');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
  {
    // Своя зарплата — у кассира во вкладке «Аккаунт»
    const { ctx, page, base, errors: e } = await open(side, { user: 'op' });
    await page.goto(`${base}/settings?tab=account`);
    await page.getByText('Моя зарплата').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'a1-my-pay');
    errors[`${side}-account`] = e;
    await ctx.close();
  }
}
