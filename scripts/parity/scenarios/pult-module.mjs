// Сверка переноса пульта в modules/pult (учебник, глава 10): пульт с частями «Смены» из модуля (после) против
// пульта, который сам рисовал панель «Смена» и полосу «Смена не открыта» (до). Объявления — на серверных функциях.
// Полосу видно только без открытой смены: сценарий на время помечает смену сданной прямо в тестовой базе
// (PARITY_DB — строка подключения суперпользователя) и возвращает её — одинаково на обеих сторонах.
import pg from 'pg';

async function withShiftClosed(run) {
  const db = new pg.Client({ connectionString: process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test' });
  await db.connect();
  const { rows } = await db.query(`SELECT id FROM shifts WHERE business_id = 1 AND status = 'open'`);
  const id = rows[0]?.id;
  if (id) await db.query(`UPDATE shifts SET status = 'closed', closed_at = now() WHERE id = $1`, [id]);
  try {
    await run();
  } finally {
    if (id) await db.query(`UPDATE shifts SET status = 'open', closed_at = NULL WHERE id = $1`, [id]);
    await db.end();
  }
}

export default async function pultModule({ side, open, shot, settle, errors }) {
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    await page.goto(`${base}/`);
    await page.waitForSelector('main section');
    await page.getByText('Записка прошлой смены').first().waitFor({ timeout: 10000 }).catch(() => {});
    await settle(page, 3000);
    await shot(page, side, 'd1-pult');
    await page.getByRole('button', { name: 'Объявление', exact: true }).click();
    await settle(page, 600);
    await shot(page, side, 'd2-announce');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  await withShiftClosed(async () => {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    await page.goto(`${base}/`);
    await page.getByText('Смена не открыта.').first().waitFor();
    await settle(page, 3000);
    await shot(page, side, 'b1-no-shift');
    await page.getByRole('button', { name: 'Открыть смену' }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1200);
    await shot(page, side, 'b2-open-sheet');
    errors[`${side}-banner`] = e;
    await ctx.close();
  });
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/`);
    await settle(page, 3000);
    await shot(page, side, 'm1-main');
    await page.getByRole('tab', { name: /Важное/ }).click();
    await settle(page, 1500);
    await shot(page, side, 'm2-alerts');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
