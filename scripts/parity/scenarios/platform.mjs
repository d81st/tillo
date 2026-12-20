// Сверка переноса входа, подписки и панели администратора на серверные функции (учебник, глава 23): адреса /api/auth,
// /api/platform, /api/billing, /api/account (до) и rpc.auth/platform/billing/account (после).
// Только просмотр и открытые окна без сохранения — обе стороны смотрят в одну базу. Нужны пароли root и multi в PARITY_PASS.
export default async function platform({ side, open, shot, settle, errors }) {
  {
    // Администратор системы: бизнесы, окна оплаты и доступа, вкладки «Подписка», «Входы», «Закрытые», новый бизнес
    const { ctx, page, base, errors: e } = await open(side, { user: 'root' });
    await page.goto(`${base}/`);
    await page.locator('table').first().waitFor();
    await settle(page, 1500);
    await shot(page, side, 'p1-businesses');

    const menu = async (item) => {
      await page.locator('tbody tr').nth(1).getByRole('button').last().click();
      // Меню встаёт на место за кадр-другой: нажатие раньше заставило бы Playwright прокрутить страницу к меню
      await settle(page, 400);
      await page.getByRole('menuitem', { name: item }).click();
      await page.getByRole('dialog').waitFor();
      await settle(page, 1200);
    };
    await menu('Принять оплату подписки');
    await shot(page, side, 'p2-pay');
    await page.keyboard.press('Escape');
    await settle(page, 600);
    await menu('Доступ без оплаты');
    await shot(page, side, 'p3-access');
    await page.keyboard.press('Escape');
    await settle(page, 600);

    await page.getByRole('button', { name: 'Зарегистрировать бизнес' }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 800);
    await shot(page, side, 'p4-create');
    await page.keyboard.press('Escape');
    await settle(page, 600);

    for (const [tab, name] of [['Подписка', 'p5-billing'], ['Входы', 'p6-logins'], ['Закрытые', 'p7-closed']]) {
      await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
      await settle(page, 1500);
      await shot(page, side, name);
    }
    errors[`${side}-root`] = e;
    await ctx.close();
  }
  {
    // Владелец нескольких бизнесов: «Все мои бизнесы» и «Настройки → Подписка», «Аккаунт»
    const { ctx, page, base, errors: e } = await open(side, { user: 'multi' });
    await page.goto(`${base}/businesses`);
    await settle(page, 2500);
    await shot(page, side, 'o1-businesses');
    await page.goto(`${base}/settings?tab=subscription`);
    await settle(page, 2000);
    await shot(page, side, 'o2-subscription');
    await page.goto(`${base}/settings?tab=account`);
    await settle(page, 1500);
    await shot(page, side, 'o3-account');
    errors[`${side}-owner`] = e;
    await ctx.close();
  }
}
