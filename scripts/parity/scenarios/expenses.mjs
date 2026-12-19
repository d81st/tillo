// Сверка пилота модуля в одной папке (учебник, глава 7): «Расходы» на адресах (до) и на серверных функциях (после).
// Стороны работают с одной базой по очереди, поэтому каждая сторона добавляет расход и сама же его удаляет —
// следующая видит те же данные. Снимки: список, окно «Новый расход», ошибка суммы, новый расход в списке, отбор по
// категории, удаление; то же на телефоне и расходы смены на «Смене».
export default async function expenses({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    await page.goto(`${base}/expenses`);
    await page.getByText('Итого за период').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd1-list');

    await page.getByRole('button', { name: 'Расход', exact: true }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page);
    await shot(page, side, 'd2-sheet');
    // Без суммы — ошибка под полем, окно не закрывается
    await page.getByRole('dialog').getByRole('button', { name: 'Добавить' }).click();
    await settle(page);
    await shot(page, side, 'd3-no-amount');

    await page.getByRole('dialog').locator('input').first().click();
    await page.keyboard.type('12345');
    await page.getByRole('dialog').getByText('Аренда', { exact: true }).click();
    await page.getByRole('dialog').getByText('Картой', { exact: true }).click();
    await page.getByRole('dialog').getByPlaceholder('Вода, 2 упаковки').fill('Сверка пилота');
    await settle(page);
    await shot(page, side, 'd4-filled');
    await page.getByRole('dialog').getByRole('button', { name: 'Добавить' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('cell', { name: 'Сверка пилота' }).waitFor();
    await settle(page, 1500);
    await shot(page, side, 'd5-added');

    // Отбор по категории — нажатием на строку «По категориям»
    await page.getByRole('button', { name: /^Аренда/ }).click();
    await settle(page, 1200);
    await shot(page, side, 'd6-filter');
    await page.getByRole('button', { name: /^Аренда/ }).click();
    await settle(page, 1200);

    await page.getByRole('row', { name: /Сверка пилота/ }).getByRole('button', { name: 'Удалить расход' }).click();
    await page.getByRole('alertdialog').waitFor();
    await settle(page);
    await shot(page, side, 'd7-confirm');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
    await page.getByRole('cell', { name: 'Сверка пилота' }).waitFor({ state: 'detached' });
    await settle(page, 1500);
    await shot(page, side, 'd8-deleted');

    await page.goto(`${base}/shift`);
    await settle(page, 2500);
    await shot(page, side, 'd9-shift');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/expenses`);
    await page.getByText('Итого за период').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'm1-list');
    await page.getByText('7 дней', { exact: true }).click();
    await settle(page, 1500);
    await shot(page, side, 'm2-week');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
