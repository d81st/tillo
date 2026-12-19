// Сверка магазина и доставки (учебник, глава 16): те же экраны до и после переезда в modules/shop и modules/delivery
// и перевода на серверные функции. Только просмотр и окна без записи: заказы магазина (ждёт оплату, у курьера, отменён),
// окно нового заказа, окно заказов из Telegram, экран курьера, телефон.
// Бизнес — магазин из тестов API («Маркет Бот», администратор botadm; PARITY_PASS должен знать его пароль).
// Открытые заказы сценарий заводит сам (PARITY_DB — суперпользователь тестовой базы): после тестов все заказы
// закрыты, и обе стороны показали бы почти пустые списки — сверка ничего не проверила бы.
import pg from 'pg';

const DB = process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';

async function prepare() {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  const biz = (await db.query(`SELECT business_id FROM users WHERE username = 'botadm'`)).rows[0].business_id;
  const open = (await db.query(`SELECT count(*)::int AS n FROM shop_orders WHERE business_id = $1 AND status = 'open'`, [biz])).rows[0].n;
  if (!open) {
    const goods = (await db.query(`SELECT id, name, price FROM products WHERE business_id = $1 AND is_active AND NOT by_weight ORDER BY id LIMIT 2`, [biz])).rows;
    const orders = [
      ['open', 'pickup', null, 'Азиз', '+998901112233', ''],
      ['open', 'delivery', 'ready', 'Мадина', '+998907778899', 'Юнусабад 4, дом 7'],
      ['paid', 'delivery', 'out', 'Шахло', '+998935556677', 'Чиланзар 9, дом 3'],
    ];
    for (const [i, [status, fulfillment, ds, name, phone, address]] of orders.entries()) {
      const g = goods[i % goods.length];
      const id = (
        await db.query(
          `INSERT INTO shop_orders (business_id, customer_name, phone, status, fulfillment, address, delivery_status, total, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() - make_interval(mins => $9)) RETURNING id`,
          [biz, name, phone, status, fulfillment, address, ds, status === 'paid' ? g.price * 2 : null, 30 - i * 10],
        )
      ).rows[0].id;
      await db.query(`INSERT INTO shop_order_items (business_id, order_id, product_id, name, price, qty) VALUES ($1, $2, $3, $4, $5, 2)`, [biz, id, g.id, g.name, g.price]);
    }
  }
  await db.end();
}

export default async function shop({ side, open, shot, settle, errors }) {
  await prepare();
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'botadm' });
    const visit = async (path, name, wait = 2500) => {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('main');
      await settle(page, wait);
      await shot(page, side, name);
    };
    await visit('/shop', 's1-shop');
    // Окно нового заказа (каталог) и окно заказов из Telegram
    await page.getByRole('button', { name: 'Заказ', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 's2-new-order');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: /Telegram/ }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page, 1500);
    await shot(page, side, 's3-telegram');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await visit('/delivery', 's4-delivery');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'botadm' });
    for (const [path, name] of [['/shop', 'm1-shop'], ['/delivery', 'm2-delivery']]) {
      await page.goto(`${base}${path}`);
      await page.waitForSelector('main');
      await settle(page, 2500);
      await shot(page, side, name);
    }
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
