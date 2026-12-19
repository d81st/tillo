// Сверка салона (учебник, глава 18): те же экраны до и после переезда в modules/salon и перевода на серверные функции.
// Только просмотр и окна без записи: день салона (клиент у мастера, очередь, запись на вечер), карточка визита
// с историей клиента, график мастеров, абонементы, сертификаты, услуги в настройках, телефон.
// Модуль «Салон» и визиты на сегодня сценарий заводит сам (PARITY_DB — суперпользователь тестовой базы): после
// тестов визиты салона — на другие дни, и обе стороны показали бы пустой день.
import pg from 'pg';

const DB = process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';

async function prepare() {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`UPDATE business_settings SET modules = array_append(modules, 'salon') WHERE business_id = 1 AND NOT 'salon' = ANY(modules)`);
  const today = (await db.query(`SELECT count(*)::int AS n FROM visits WHERE business_id = 1 AND note = 'сверка'`)).rows[0].n;
  if (!today) {
    const masters = (await db.query(`SELECT id FROM users WHERE business_id = 1 AND role = 'master' AND username IN ('master1', 'master2') ORDER BY username`)).rows.map((r) => r.id);
    const svc = (await db.query(`SELECT id, name, price, duration_min FROM services WHERE business_id = 1 AND is_active ORDER BY id LIMIT 1`)).rows[0];
    const add = async (sql, params) => {
      const id = (await db.query(sql, params)).rows[0].id;
      if (svc) await db.query(`INSERT INTO visit_items (business_id, visit_id, service_id, name, price, qty, duration_min, master_id) VALUES (1, $1, $2, $3, $4, 1, $5, $6)`, [id, svc.id, svc.name, svc.price, svc.duration_min, params[0] ?? null]);
    };
    await add(`INSERT INTO visits (business_id, master_id, status, customer_name, started_at, queued_at, note) VALUES (1, $1, 'in_service', 'Гость у мастера', now() - interval '20 minutes', now() - interval '25 minutes', 'сверка') RETURNING id`, [masters[0]]);
    await add(`INSERT INTO visits (business_id, master_id, status, customer_name, queued_at, note) VALUES (1, $1, 'waiting', 'Гость в очереди', now() - interval '10 minutes', 'сверка') RETURNING id`, [null]);
    await add(
      `INSERT INTO visits (business_id, master_id, status, customer_name, starts_at, ends_at, note) VALUES (1, $1, 'booked', 'Гость на вечер', date_trunc('hour', now()) + interval '3 hours', date_trunc('hour', now()) + interval '4 hours', 'сверка') RETURNING id`,
      [masters[1]],
    );
  }
  await db.end();
}

export default async function salon({ side, open, shot, settle, errors }) {
  await prepare();
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    const sheet = async (name, file) => {
      await page.getByRole('button', { name, exact: true }).first().click();
      await page.getByRole('dialog').waitFor();
      await settle(page, 1500);
      await shot(page, side, file);
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
    };
    await page.goto(`${base}/salon`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'v1-day');
    // Карточка визита: клиент у мастера (с историей клиента)
    await page.getByRole('button', { name: /Гость у мастера/ }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'v2-visit');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await sheet('График', 'v3-schedule');
    await sheet('Абонементы', 'v4-passes');
    await sheet('Сертификаты', 'v5-gifts');
    await page.goto(`${base}/settings?tab=services`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'v6-services');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/salon`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'm1-day');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
