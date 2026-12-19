// Сверка переноса «Смены» в modules/shifts (учебник, глава 9): адреса (до) и серверные функции (после).
// Смену не открываем и не сдаём: это меняет историю для второй стороны. Открытие, сдачу, подтверждение и отказы
// проверяют тесты API; здесь — экран открытой смены, окна инкассации и сдачи (с ошибкой пустой суммы), история с
// отчётом прошлой смены, телефон и пульт с запиской смены.
export default async function shifts({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    await page.goto(`${base}/shift`);
    await page.getByRole('button', { name: 'Закрыть смену' }).waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd1-current');

    await page.getByRole('button', { name: 'Инкассация' }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page);
    await shot(page, side, 'd2-cash-sheet');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await page.getByRole('button', { name: 'Закрыть смену' }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1000);
    await shot(page, side, 'd3-close-sheet');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    // История: прошлая смена раскрывается, «Отчёт смены» — окно с деньгами смены
    const { ctx, page, base, errors: e } = await open(side, { user: 'owner' });
    await page.goto(`${base}/shift`);
    await page.getByText('Прошлые смены').first().waitFor();
    await settle(page, 1500);
    await shot(page, side, 'h1-owner');
    await page.getByRole('button', { name: 'Отчёт смены' }).first().click({ timeout: 5000 }).catch(async () => {
      await page.locator('tbody tr').first().click();
      await settle(page, 600);
      await page.getByRole('button', { name: 'Отчёт смены' }).first().click();
    });
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'h2-report');
    errors[`${side}-history`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/shift`);
    await page.getByRole('button', { name: 'Закрыть смену' }).waitFor();
    await settle(page, 1500);
    await shot(page, side, 'm1-current');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
  {
    // Пульт берёт записку смены и окно открытия из модуля
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    await page.goto(`${base}/`);
    await page.waitForSelector('main section');
    await settle(page, 3000);
    await shot(page, side, 'p1-pult');
    errors[`${side}-pult`] = e;
    await ctx.close();
  }
}
