// Сверка кафе (учебник, глава 15): те же экраны до и после переезда в modules/cafe и перевода на серверные функции.
// Только просмотр и окна без записи: зал с открытым заказом, окно заказа, кухня, официанты, столы в настройках,
// печать заказа и QR-кодов, меню гостя по QR (без входа), телефон. Таймеры «N мин назад» могут отличаться на минуту.
// Модуль «Кафе» и открытый заказ сценарий заводит сам (PARITY_DB — суперпользователь тестовой базы): без них обе
// стороны показали бы пустой зал и совпали — сверка ничего не проверила бы.
import pg from 'pg';

const DB = process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';

/** Кафе в бизнесе 1 и открытый заказ за первым столом: позиции «у официанта», «на кухне» и «готово». Номер заказа и код меню */
async function prepare() {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`UPDATE business_settings SET modules = array_append(modules, 'cafe') WHERE business_id = 1 AND NOT 'cafe' = ANY(modules)`);
  let order = (await db.query(`SELECT id FROM cafe_orders WHERE business_id = 1 AND status = 'open' ORDER BY id LIMIT 1`)).rows[0]?.id;
  if (!order) {
    const table = (await db.query(`SELECT id FROM cafe_tables WHERE business_id = 1 AND is_active ORDER BY sort_order, id LIMIT 1`)).rows[0].id;
    const adm = (await db.query(`SELECT id FROM users WHERE business_id = 1 AND username = 'adm'`)).rows[0].id;
    const goods = (await db.query(`SELECT id, name, price FROM products WHERE business_id = 1 AND is_active AND for_sale AND price > 0 ORDER BY id LIMIT 3`)).rows;
    order = (
      await db.query(`INSERT INTO cafe_orders (business_id, table_id, guests, waiter_id, opened_at) VALUES (1, $1, 3, $2, now() - interval '35 minutes') RETURNING id`, [table, adm])
    ).rows[0].id;
    const states = [
      ["new", null, null],
      ["sent", "now() - interval '20 minutes'", null],
      ["ready", "now() - interval '25 minutes'", "now() - interval '5 minutes'"],
    ];
    for (let i = 0; i < goods.length; i++) {
      const [status, sent, ready] = states[i];
      await db.query(
        `INSERT INTO cafe_order_items (business_id, order_id, product_id, name, price, qty, status, created_by, sent_at, ready_at, note)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, ${sent ?? 'NULL'}, ${ready ?? 'NULL'}, $8)`,
        [order, goods[i].id, goods[i].name, goods[i].price, i + 1, status, adm, i === 1 ? 'без льда' : ''],
      );
    }
  }
  const token = (await db.query(`SELECT menu_token FROM business_settings WHERE business_id = 1`)).rows[0].menu_token;
  await db.end();
  return { order, token };
}

export default async function cafe({ side, open, shot, settle, errors }) {
  const { order, token } = await prepare();
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    const visit = async (path, name, wait = 2500) => {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('main, body');
      await settle(page, wait);
      await shot(page, side, name);
    };
    await visit('/cafe', 'c1-hall');
    // Окно заказа за столом (счёт не открыть: пока есть позиция «не отправлено», главная кнопка — «На кухню»)
    await page.getByRole('button', { name: /Стол 1/ }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 'c2-order');
    await page.keyboard.press('Escape');
    await visit('/kitchen', 'c4-kitchen');
    await visit('/waiters', 'c5-waiters');
    await visit('/settings?tab=tables', 'c6-settings-tables');
    await visit(`/print/order/${order}`, 'c7-print-order');
    await visit('/print/menu-qr', 'c8-print-qr');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    // Гость по QR — без входа
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: null });
    await page.goto(`${base}/m/${token}?t=1`);
    await settle(page, 2500);
    await shot(page, side, 'm1-guest-menu');
    errors[`${side}-guest`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/cafe`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'm2-hall');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
