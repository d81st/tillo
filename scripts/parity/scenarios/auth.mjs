// Сверка страниц входа на Solid (учебник, глава 25): вход, подключение кассы, регистрация, смена временного пароля,
// первая настройка. Ничего не сохраняет. Нужны: сотрудник tmppw с временным паролем и владелец own3debts, у которого бизнес
// ещё не настроен (пароли — в PARITY_PASS).
export default async function auth({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: null });
    await page.goto(`${base}/login`);
    await page.locator('input[autocomplete="username"]').waitFor();
    await settle(page, 1200);
    await shot(page, side, 'a1-login');
    // Пустая форма — подсказки у полей
    await page.getByRole('button', { name: 'Войти' }).click();
    await settle(page, 600);
    await shot(page, side, 'a2-login-empty');
    // Неверный пароль — текст под формой
    await page.fill('input[autocomplete="username"]', 'owner');
    await page.fill('input[autocomplete="current-password"]', 'wrong-pass');
    await page.getByRole('button', { name: 'Войти' }).click();
    await settle(page, 1500);
    await shot(page, side, 'a3-login-wrong');
    await page.getByRole('button', { name: 'Показать пароль' }).click();
    await settle(page, 400);
    await shot(page, side, 'a4-login-show');
    await page.getByRole('button', { name: 'Подключить это устройство как кассу' }).click();
    await settle(page, 1200);
    await shot(page, side, 'a5-device');
    await page.fill('input[inputmode="numeric"]', '12ab3');
    await settle(page, 400);
    await shot(page, side, 'a6-device-code');
    await page.goto(`${base}/register`);
    await settle(page, 1500);
    await shot(page, side, 'a7-register');
    errors[`${side}-guest`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'tmppw' });
    await page.goto(`${base}/`);
    await settle(page, 2000);
    await shot(page, side, 'b1-password');
    await page.getByRole('button', { name: 'Сохранить и войти' }).click();
    await settle(page, 600);
    await shot(page, side, 'b2-password-empty');
    errors[`${side}-password`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'own3debts' });
    await page.goto(`${base}/`);
    await settle(page, 2000);
    await shot(page, side, 'c1-onboarding');
    await page.getByRole('button', { name: 'Дальше' }).click();
    await settle(page, 1200);
    await shot(page, side, 'c2-onboarding-modules');
    errors[`${side}-onboarding`] = e;
    await ctx.close();
  }
}
