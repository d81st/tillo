// Сверка частей ядра, которые переходят с адресов на серверные функции (учебник, глава 27 и дальше): настройки бизнеса
// (бонусы, баллы доверия, нумерация), клиенты и карточка клиента, поставщики в баре, сотрудники, должники, быстрый поиск.
// Только просмотр.
export default async function core({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'owner' });
    await page.goto(`${base}/settings?tab=business`);
    await settle(page, 2500);
    await shot(page, side, 's1-business');
    for (const [title, name] of [['Бонусы клиентам', 's2-loyalty'], ['Баллы доверия', 's3-trust']]) {
      const el = page.getByText(title, { exact: false }).first();
      if (await el.count()) {
        await el.scrollIntoViewIfNeeded();
        await settle(page, 600);
        await shot(page, side, name);
      }
    }
    // низ вкладки «Клуб»: шаблоны документов и бот для клиентов
    await page.getByText('Шаблоны документов', { exact: false }).first().scrollIntoViewIfNeeded().catch(() => {});
    await settle(page, 600);
    await shot(page, side, 's4-documents');
    await page.mouse.wheel(0, 5000);
    await settle(page, 600);
    await shot(page, side, 's5-bottom');
    for (const tab of ['modules', 'devices', 'payments', 'rates', 'account']) {
      await page.goto(`${base}/settings?tab=${tab}`);
      await settle(page, 2500);
      await shot(page, side, `s6-${tab}`);
    }

    await page.goto(`${base}/customers`);
    await page.locator('tbody tr').first().waitFor();
    await settle(page, 1500);
    await shot(page, side, 'c1-customers');
    await page.locator('tbody tr').first().click();
    await settle(page, 2000);
    await shot(page, side, 'c2-card');

    await page.goto(`${base}/bar`);
    await settle(page, 2500);
    await shot(page, side, 'b1-bar');
    // на компьютере склад и поставщики — кнопками над товарами
    const sup = page.getByRole('button', { name: 'Поставщики' }).first();
    if (await sup.count()) {
      await sup.click();
      await page.getByRole('dialog').waitFor();
      await settle(page, 1500);
      await shot(page, side, 'b2-suppliers');
      const row = page.getByRole('dialog').getByText('ООО Напитки').first();
      if (await row.count()) {
        await row.click();
        await settle(page, 1500);
        await shot(page, side, 'b3-supplier-card');
        await page.keyboard.press('Escape');
        await settle(page, 400);
      }
      await page.keyboard.press('Escape');
      await settle(page, 500);
    }

    // отчёты: период, смена, раскрытие строки до операций
    for (const [label, name] of [['Сегодня', 'r1-today'], ['7 дней', 'r2-week'], ['Текущая смена', 'r3-shift']]) {
      if (!page.url().endsWith('/reports')) {
        await page.goto(`${base}/reports`);
        await settle(page, 2500);
      }
      const btn = page.getByRole('radio', { name: label }).or(page.getByRole('button', { name: label, exact: true })).first();
      if (!(await btn.count())) continue;
      await btn.click();
      await settle(page, 2500);
      await shot(page, side, name);
    }
    const line = page.locator('main button.w-full.text-left:not([disabled])').first();
    if (await line.count()) {
      await line.scrollIntoViewIfNeeded();
      await line.click();
      await settle(page, 2000);
      await shot(page, side, 'r4-details');
    }

    // касса бара: окна прихода и возврата, ревизия склада
    for (const [label, name] of [['Приход', 'b4-receipt'], ['Приходы', 'b4-receipts'], ['Возврат', 'b5-return'], ['Склад и бар', 'b6-stock'], ['Остатки', 'b6-stock']]) {
      await page.goto(`${base}/bar`);
      await settle(page, 2000);
      const btn = page.getByRole('button', { name: label, exact: true }).first();
      if (!(await btn.count())) continue;
      await btn.click();
      await page.getByRole('dialog').waitFor().catch(() => {});
      await settle(page, 1500);
      await shot(page, side, name);
    }
    await page.goto(`${base}/stock-count`);
    await settle(page, 2500);
    await shot(page, side, 'b7-count');

    await page.goto(`${base}/staff`);
    await settle(page, 2500);
    await shot(page, side, 'u1-staff');

    await page.keyboard.press('Control+k');
    await settle(page, 600);
    await page.keyboard.type('PS');
    await settle(page, 1500);
    await shot(page, side, 'q1-search');
    errors[`${side}-owner`] = e;
    await ctx.close();
  }
  {
    // баллы доверия — у бизнеса с модулем долгов
    const { ctx, page, base, errors: e } = await open(side, { user: 'own3debts' });
    await page.goto(`${base}/settings?tab=business`);
    await settle(page, 2500);
    const el = page.getByText('Баллы доверия', { exact: false }).first();
    if (await el.count()) {
      await el.scrollIntoViewIfNeeded();
      await settle(page, 600);
      await shot(page, side, 't1-trust');
    }
    // долги: вкладки должников, карточка клиента с кредитной историей, пульт со списком «позвонить»
    for (const [tab, name] of [['active', 'd1-active'], ['calls', 'd2-calls'], ['closed', 'd3-closed'], ['approve', 'd4-approve']]) {
      await page.goto(`${base}/debtors?tab=${tab}`);
      await settle(page, 2500);
      await shot(page, side, name);
    }
    await page.goto(`${base}/customers`);
    await page.locator('tbody tr').first().waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd5-customers');
    await page.locator('tbody tr').first().click();
    await settle(page, 2500);
    await shot(page, side, 'd6-card');
    for (const [title, name] of [['История долгов', 'd6a-history'], ['Изменить данные', 'd6b-edit']]) {
      await page.getByText(title, { exact: true }).first().click();
      await settle(page, 2000);
      await shot(page, side, name);
      await page.keyboard.press('Escape');
      await settle(page, 600);
    }
    await page.goto(`${base}/`);
    await settle(page, 3000);
    await shot(page, side, 'd7-pult');
    errors[`${side}-debts`] = e;
    await ctx.close();
  }
}
