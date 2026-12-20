import assert from 'node:assert/strict';
import { createRpcClient } from '@tillo/rpc/client';
import type { ServerFns } from '../server-fns.js';
import { base, pool, owner, admin, rpc, report, asApi, setModules, test, type RpcFailure } from './kit.js';

/** Кафе, техкарты, ревизия склада, товары */
export default function cafeTests() {

  test(550, 'кафе: столы, заказ официанта, кухня, подача, оплата через кассу, отмены и скидка', async () => {
    const me = await rpc(owner).auth.me();
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      const login = async (u: string, pw: string) =>
        (await rpc('').auth.login({ username: u, password: pw })).token;
      await rpc(admin).users.create({ username: 'waiter1', password: 'waiter-pass-1', fullName: 'Жасур', role: 'waiter' });
      await rpc(admin).users.create({ username: 'cook1', password: 'cook-pass-12', fullName: 'Шеф', role: 'cook' });
      const waiter = await login('waiter1', 'waiter-pass-1');
      const cook = await login('cook1', 'cook-pass-12');

      // Столы ведёт администратор
      assert.equal((await asApi(rpc(waiter).cafe.tables.save({ name: 'Стол 1' }))).status, 403);
      const t1 = await rpc(admin).cafe.tables.save({ name: 'Стол 1', zone: 'Зал', seats: 4 });
      const t2 = await rpc(admin).cafe.tables.save({ name: 'Стол 2', zone: 'Терраса', seats: 2 });
      const plov = await rpc(owner).products.save({ name: 'Плов', price: 35000, costPrice: 15000, unit: 'portion', trackStock: false, category: 'Горячее' });
      const tea = await rpc(owner).products.save({ name: 'Чай зелёный', price: 5000, costPrice: 500, trackStock: false, category: 'Напитки' });
      const cola = await rpc(owner).products.save({ name: 'Кола 0.5', price: 9000, costPrice: 6000, trackStock: true, stockQty: 2, category: 'Напитки' });

      // Официант открывает заказ на стол; второй заказ на тот же стол — нельзя
      const o = await rpc(waiter).cafe.orders.open({ tableId: t1.id, guests: 3 });
      assert.equal((await asApi(rpc(waiter).cafe.orders.open({ tableId: t1.id }))).data.code, 'TABLE_BUSY');
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: plov.id });
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: plov.id, qty: 2 });
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: tea.id, qty: 2, note: 'без сахара' });
      // Сколько колы есть — столько и заказать
      assert.equal((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: cola.id, qty: 3 }))).data.code, 'OUT_OF_STOCK');
      let ord = await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: cola.id, qty: 1 });
      const plovLine = ord.items.find((i: any) => i.productId === plov.id)!;
      assert.equal(plovLine.qty, 3, 'одинаковые позиции складываются');
      assert.equal(ord.total, 3 * 35000 + 2 * 5000 + 9000);
      assert.equal(ord.newCount, 3);

      // До отправки на кухню повар ничего не видит; оплатить неотправленное нельзя
      assert.equal((await rpc(cook).cafe.kitchen.queue()).length, 0);
      await rpc(waiter).cafe.orders.updateItem({ itemId: plovLine.id, qty: 2 });
      ord = await rpc(waiter).cafe.orders.send({ id: o.id });
      assert.equal(ord.newCount, 0);
      const kitchen = await rpc(cook).cafe.kitchen.queue();
      assert.equal(kitchen.length, 3);
      assert.equal(kitchen.find((k: any) => k.name === 'Чай зелёный')?.note, 'без сахара');
      assert.equal(kitchen[0].tableName, 'Стол 1');
      // После кухни количество не поменять
      assert.equal((await asApi(rpc(waiter).cafe.orders.updateItem({ itemId: plovLine.id, qty: 5 }))).data.code, 'SENT');

      // Повар: готовлю → готово; официант статусы кухни не ставит, а подаёт
      assert.equal((await asApi(rpc(waiter).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'cooking' }))).status, 403);
      await rpc(cook).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'cooking' });
      ord = await rpc(cook).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'ready' });
      assert.equal(ord.readyCount, 1);
      assert.equal((await asApi(rpc(cook).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'served' }))).status, 403);
      await rpc(waiter).cafe.kitchen.setStatus({ itemId: plovLine.id, status: 'served' });
      // Напиток — подали сразу, без кухни
      const teaLine = ord.items.find((i: any) => i.productId === tea.id)!;
      await rpc(waiter).cafe.kitchen.setStatus({ itemId: teaLine.id, status: 'served' });

      // Отмена позиции с кухни: официанту — нельзя, кассиру — с причиной
      const colaLine = ord.items.find((i: any) => i.productId === cola.id)!;
      assert.equal((await asApi(rpc(waiter).cafe.orders.cancelItem({ itemId: colaLine.id, reason: 'передумали' }))).status, 403);
      assert.equal((await asApi(rpc().cafe.orders.cancelItem({ itemId: colaLine.id }))).data.field, 'reason');
      ord = await rpc().cafe.orders.cancelItem({ itemId: colaLine.id, reason: 'Гость передумал' });
      assert.equal(ord.total, 2 * 35000 + 2 * 5000);

      // Пересадка за другой стол
      ord = await rpc(waiter).cafe.orders.move({ id: o.id, tableId: t2.id });
      assert.equal(ord.tableName, 'Стол 2');

      // Счёт: официант без права оплаты — нет; кассир — через кассу смены
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 100000 });
      assert.equal((await asApi(rpc(waiter).cafe.orders.pay({ id: o.id, payRest: 'cash' }))).status, 403);
      // Оплата заказа — новый чек и списание склада: «Бар» и остатки узнают сразу (живые данные)
      const liveLib = await import('../core/live/index.js');
      const liveTopics: string[] = [];
      const liveSub = liveLib.subscribe((await rpc().auth.me()).businessId!, undefined, (ev) => liveTopics.push(...ev.topics));
      const paid = await rpc().cafe.orders.pay({ id: o.id, payRest: 'cash' });
      await new Promise((r) => setTimeout(r, 300));
      liveSub.unsubscribe();
      const moved = (await pool.query(`SELECT 1 FROM stock_moves WHERE sale_id = $1`, [paid.saleId])).rowCount;
      assert.ok(liveTopics.includes('sales') && (!moved || liveTopics.includes('products')), `темы: ${liveTopics.join(', ')}, движений склада: ${moved}`);
      assert.equal(paid.status, 'paid');
      assert.equal(paid.total, 80000);
      const sale = (await pool.query('SELECT total, payment_method, order_id FROM sales WHERE id = $1', [paid.saleId])).rows[0];
      assert.deepEqual([Number(sale.total), sale.payment_method, sale.order_id], [80000, 'cash', o.id]);
      const lines = (await pool.query('SELECT product_name, qty, amount FROM sale_items WHERE sale_id = $1 ORDER BY id', [paid.saleId])).rows;
      assert.equal(lines.length, 2, 'отменённая кола не в чеке');
      // Стол свободен, кухня пустая, кола осталась на складе
      const board = await rpc(waiter).cafe.orders.board();
      assert.equal(board.orders.filter((x: any) => x.tableId === t2.id).length, 0);
      assert.equal((await rpc(cook).cafe.kitchen.queue()).length, 0);
      assert.equal((await rpc(owner).products.list()).find((p: any) => p.id === cola.id)!.stockQty, 2);
      assert.equal((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: tea.id }))).data.code, 'NOT_ACTIVE');

      // С собой: скидка 10% администратором; кола списывается со склада при оплате
      const take = await rpc(waiter).cafe.orders.open({ tableId: null, label: 'Самса с собой' });
      await rpc(waiter).cafe.orders.addItem({ id: take.id, productId: cola.id, qty: 2 });
      await rpc(waiter).cafe.orders.send({ id: take.id });
      const disc = await asApi(rpc(admin).cafe.orders.pay({ id: take.id, payRest: 'card', discount: { percent: 10 } }));
      assert.equal(disc.data.field, 'reason');
      const paid2 = await rpc(admin).cafe.orders.pay({ id: take.id, payRest: 'card', discount: { percent: 10, reason: 'Постоянный гость' } });
      assert.equal(paid2.discount, 1800);
      assert.equal(paid2.total, 16200);
      assert.equal((await rpc(owner).products.list()).find((p: any) => p.id === cola.id)!.stockQty, 0);

      // Пустой заказ официант отменяет сам; модуль выключен — раздел закрыт
      const empty = await rpc(waiter).cafe.orders.open({ tableId: t1.id });
      assert.equal((await rpc(waiter).cafe.orders.cancel({ id: empty.id })).status, 'cancelled');
    } finally {
      await setModules(oldModules);
    }
    assert.equal((await asApi(rpc().cafe.orders.board())).data.code, 'MODULE_OFF');
  });

  test(560, 'кафе: варианты и добавки блюд, обслуживание в счёте за столом', async () => {
    const me = await rpc(owner).auth.me();
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      const login = async (u: string, pw: string) =>
        (await rpc('').auth.login({ username: u, password: pw })).token;
      const waiter = await login('waiter1', 'waiter-pass-1');
      const kebab = await rpc(owner).products.save({ name: 'Шашлык (вар.)', price: 25000, costPrice: 10000, trackStock: false });
      // Группа выбора из одного варианта и вариант без группы — ошибки
      assert.equal((await asApi(rpc(owner).products.setOptions({ id: kebab.id, options: [{ kind: 'one', group: 'Мясо', name: 'Баранина' }] }))).data.field, 'options');
      assert.equal((await asApi(rpc(owner).products.setOptions({ id: kebab.id, options: [{ kind: 'one', name: 'Баранина' }] }))).data.field, 'options');
      assert.equal((await asApi(rpc(waiter).products.setOptions({ id: kebab.id, options: [] }))).status, 403);
      const saved = await rpc(owner).products.setOptions({ id: kebab.id, options: [
          { kind: 'one', group: 'Мясо', name: 'Говядина', priceDelta: 0 },
          { kind: 'one', group: 'Мясо', name: 'Баранина', priceDelta: 5000 },
          { kind: 'add', name: 'Лук', priceDelta: 0 },
          { kind: 'add', name: 'Соус', priceDelta: 2000 },
        ], });
      const [beef, lamb, onion, sauce] = saved.options;
      const menu = await rpc(waiter).products.list();
      assert.equal(menu.find((p: any) => p.id === kebab.id)!.options.length, 4);

      const t = await rpc(admin).cafe.tables.save({ name: 'Стол В' });
      await rpc(admin).cafe.settings.save({ servicePct: 10 });
      assert.equal((await asApi(rpc(admin).cafe.settings.save({ servicePct: 50 }))).status, 400);
      const o = await rpc(waiter).cafe.orders.open({ tableId: t.id });
      // Без выбора мяса — нельзя; два варианта мяса — нельзя
      assert.match((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id }))).data.error, /Мясо/);
      assert.equal((await asApi(rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [beef.id, lamb.id] }))).status, 400);
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [lamb.id, sauce.id], qty: 2 });
      await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [lamb.id, sauce.id] });
      let ord = await rpc(waiter).cafe.orders.addItem({ id: o.id, productId: kebab.id, options: [beef.id, onion.id] });
      // Одинаковые варианты — одна строка, другие — отдельная; цена — с прибавками
      assert.equal(ord.items.length, 2);
      const lambLine = ord.items.find((i: any) => i.options.some((x: any) => x.name === 'Баранина'))!;
      assert.equal(lambLine.qty, 3);
      assert.equal(lambLine.price, 25000 + 5000 + 2000);
      assert.equal(ord.total, 3 * 32000 + 25000);
      ord = await rpc(waiter).cafe.orders.send({ id: o.id });
      const kitchen = await rpc().cafe.kitchen.queue();
      assert.deepEqual(kitchen.find((k: any) => k.orderId === o.id && k.qty === 3)?.options, ['Баранина', 'Соус']);

      // Счёт за столом: обслуживание 10% от суммы после скидки
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 100000 });
      const paid = await rpc(admin).cafe.orders.pay({ id: o.id, payRest: 'cash', discount: { amount: 1000, reason: 'Ждали долго' } });
      assert.equal(paid.service, 12000);
      assert.equal(paid.total, 121000 - 1000 + 12000);
      assert.equal(paid.serviceAmount, 12000);
      assert.equal(paid.discountAmount, 1000);
      const sale = (await pool.query('SELECT total FROM sales WHERE id = $1', [paid.saleId])).rows[0];
      assert.equal(Number(sale.total), 132000);
      // С собой — без обслуживания
      const take = await rpc(waiter).cafe.orders.open({ tableId: null });
      await rpc(waiter).cafe.orders.addItem({ id: take.id, productId: kebab.id, options: [beef.id] });
      await rpc(waiter).cafe.orders.send({ id: take.id });
      const paid2 = await rpc(admin).cafe.orders.pay({ id: take.id, payRest: 'card' });
      assert.equal(paid2.service, 0);
      assert.equal(paid2.total, 25000);
      await rpc(admin).cafe.settings.save({ servicePct: 0 });
    } finally {
      await setModules(oldModules);
    }
  });

  test(580, 'кафе: бронь стола → заказ, чаевые официанту и выдача из кассы, QR-меню без входа', async () => {
    const me = await rpc(owner).auth.me();
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const login = async (u: string, pw: string) =>
        (await rpc('').auth.login({ username: u, password: pw })).token;
      const waiter = await login('waiter1', 'waiter-pass-1');
      const waiterId = (await rpc(waiter).auth.me()).id;
      const t = await rpc(admin).cafe.tables.save({ name: 'Бронь-стол', seats: 6 });
      const lagman = await rpc(owner).products.save({ name: 'Лагман', price: 30000, costPrice: 12000, trackStock: false, category: 'Горячее' });

      // Бронь на завтра 19:00 на 2 часа; пересечение на том же столе — нельзя, рядом по времени — можно
      const at = new Date(Date.now() + 26 * 3600_000);
      at.setMinutes(0, 0, 0);
      const r1 = await rpc(waiter).cafe.reservations.save({ tableId: t.id, customerName: 'Гость Брони', phone: '+998 90 111 22 33', guests: 4, startsAt: at.toISOString(), minutes: 120 });
      assert.equal(r1.status, 'booked');
      const clash = await asApi(rpc(waiter).cafe.reservations.save({ tableId: t.id, customerName: 'Другой', startsAt: new Date(at.getTime() + 3600_000).toISOString() }));
      assert.equal(clash.data.code, 'TABLE_BOOKED');
      const r2 = await rpc(waiter).cafe.reservations.save({ tableId: t.id, customerName: 'Поздний', startsAt: new Date(at.getTime() + 2 * 3600_000).toISOString() });
      const { config } = await import('../config.js');
      const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: config.businessTimezone }).format(new Date(at.getTime() + 2 * 3600_000));
      const day = await rpc(waiter).cafe.reservations.day({ date: ymd });
      assert.ok(day.some((x: any) => x.id === r2.id), 'бронь в списке дня');
      assert.equal((await asApi(rpc(waiter).cafe.reservations.noShow({ id: r2.id }))).status, 400, 'время ещё не наступило');
      await rpc(waiter).cafe.reservations.cancel({ id: r2.id, reason: 'Перенесли' });
      // Перенесли бронь на сейчас — гость пришёл: открывается заказ за столом
      const now = new Date(Date.now() + 60_000).toISOString();
      await rpc(waiter).cafe.reservations.save({ id: r1.id, tableId: t.id, customerId: r1.customerId, guests: 4, startsAt: now, minutes: 120 });
      const hall = await rpc(waiter).cafe.orders.board();
      assert.ok(hall.reservations.some((x: any) => x.id === r1.id), 'бронь видна в зале');
      const arrived = await rpc(waiter).cafe.reservations.arrive({ id: r1.id });
      assert.equal(arrived.status, 'arrived');
      assert.ok(arrived.orderId);
      assert.equal((await asApi(rpc(waiter).cafe.reservations.arrive({ id: r1.id }))).data.code, 'RESERVATION_CLOSED');

      // Заказ и оплата с чаевыми 5 000 наличными: в кассе, но не выручка
      const before = await report(owner, {});
      await rpc(waiter).cafe.orders.addItem({ id: arrived.orderId, productId: lagman.id, qty: 2 });
      await rpc(waiter).cafe.orders.send({ id: arrived.orderId });
      const paid = await rpc().cafe.orders.pay({ id: arrived.orderId, payRest: 'card', tip: { amount: 5000, method: 'cash' } });
      assert.equal(paid.tip, 5000);
      const after = await report(owner, {});
      assert.equal(after.cash.tips - before.cash.tips, 5000);
      assert.equal(after.kpi.revenue - before.kpi.revenue, paid.due, 'чаевые не в выручке');

      // Отчёт по официантам: официант видит только себя, управляющий — всех
      const q = { from: `${ymd.slice(0, 4)}-01-01`, to: ymd };
      const mine = await rpc(waiter).cafe.waiters.report(q);
      assert.ok(mine.rows.every((x: any) => x.userId === waiterId));
      const all = await rpc(owner).cafe.waiters.report(q);
      const w = all.rows.find((x: any) => x.userId === waiterId)!;
      assert.ok(w.orders >= 1 && w.tips >= 5000 && w.tipsOwed >= 5000);

      // Выдача чаевых — изъятие из кассы смены; больше остатка — нельзя; владелец кассу не трогает
      assert.equal((await asApi(rpc(owner).cafe.waiters.payoutTips({ userId: waiterId, amount: 3000 }))).status, 403);
      assert.equal((await asApi(rpc().cafe.waiters.payoutTips({ userId: waiterId, amount: w.tipsOwed + 1 }))).data.field, 'amount');
      await rpc().cafe.waiters.payoutTips({ userId: waiterId, amount: w.tipsOwed });
      const w2 = (await rpc(owner).cafe.waiters.report(q)).rows.find((x: any) => x.userId === waiterId)!;
      assert.equal(w2.tipsOwed, 0);

      // QR-меню: ссылка у управляющего, меню — без входа; чужой код — 404; смена кода гасит старый
      assert.equal((await asApi(rpc(waiter).cafe.menu.link())).status, 403);
      const { token } = await rpc(admin).cafe.menu.link();
      // Гость — без входа: клиент без заголовка Authorization
      const guest = createRpcClient<ServerFns>({ url: `${base}/rpc`, toError: (f) => Object.assign(new Error(f.body.error), f) as RpcFailure }).cafe.menu;
      const menu = await guest.guest({ token, table: t.id });
      assert.equal(menu.table, 'Бронь-стол');
      assert.ok(menu.categories.some((c: any) => c.items.some((i: any) => i.name === 'Лагман' && i.price === 30000)));
      assert.equal(JSON.stringify(menu).includes('costPrice'), false, 'себестоимость гостю не видна');
      assert.equal((await asApi(guest.guest({ token: 'nonexistenttoken123' }))).status, 404);
      const fresh = await rpc(admin).cafe.menu.resetLink();
      assert.notEqual(fresh.token, token);
      assert.equal((await asApi(guest.guest({ token }))).status, 404);
    } finally {
      await setModules(oldModules);
    }
  });

  test(590, 'техкарты: блюдо списывает продукты на кассе и в кафе, себестоимость из продуктов, сырьё не продаётся', async () => {
    const me = await rpc(owner).auth.me();
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'cafe', 'bar', 'shifts'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const stock = async (id: number) => {
        const p = (await rpc(owner).products.list()).find((x: any) => x.id === id)!;
        return p.stockQty + (p.warehouseQty ?? 0);
      };
      // Сырьё: рис и мясо на вес (цена закупки за кг), яйца поштучно; на экранах продажи их нет
      const rice = await rpc(owner).products.save({ name: 'Рис девзира', price: 0, costPrice: 12000, byWeight: true, trackStock: true, stockQty: 5000, forSale: false });
      const meat = await rpc(owner).products.save({ name: 'Баранина', price: 0, costPrice: 80000, byWeight: true, trackStock: true, stockQty: 3000, forSale: false });
      const egg = await rpc(owner).products.save({ name: 'Яйцо', price: 0, costPrice: 1500, trackStock: true, stockQty: 30, forSale: false });
      for (const id of [rice.id, meat.id, egg.id]) {
        const p = (await rpc(owner).products.list()).find((x: any) => x.id === id)!;
        if (p.warehouseQty) await rpc(admin).products.moveStock({ id, kind: 'to_bar', qty: p.warehouseQty });
      }
      const plov = await rpc(owner).products.save({ name: 'Плов (техкарта)', price: 35000, costPrice: 0, trackStock: true, stockQty: 0, unit: 'portion' });

      // Права и проверки состава
      assert.equal((await asApi(rpc().products.saveRecipe({ id: plov.id, items: [{ ingredientId: rice.id, qty: 150 }] }))).status, 403, 'кассир техкарты не правит');
      assert.equal((await asApi(rpc(owner).products.saveRecipe({ id: plov.id, items: [{ ingredientId: plov.id, qty: 1 }] }))).status, 400, 'не из самого себя');
      assert.equal((await asApi(rpc(owner).products.saveRecipe({ id: plov.id, items: [{ ingredientId: rice.id, qty: 100 }, { ingredientId: rice.id, qty: 50 }] }))).status, 400, 'без повторов');
      const rec = await rpc(owner).products.saveRecipe({ id: plov.id, items: [{ ingredientId: rice.id, qty: 150 }, { ingredientId: meat.id, qty: 100 }, { ingredientId: egg.id, qty: 1 }] });
      // 150 г × 12 000/кг + 100 г × 80 000/кг + 1 × 1 500 = 1 800 + 8 000 + 1 500
      assert.equal(rec.cost, 11300);
      assert.equal(rec.items.length, 3);
      const salad = await rpc(owner).products.save({ name: 'Салат', price: 15000, trackStock: false });
      assert.equal((await asApi(rpc(owner).products.saveRecipe({ id: salad.id, items: [{ ingredientId: plov.id, qty: 1 }] }))).status, 400, 'блюдо не продукт другого блюда');
      assert.equal((await asApi(rpc(owner).products.saveRecipe({ id: rice.id, items: [{ ingredientId: egg.id, qty: 1 }] }))).status, 400, 'у продукта техкарты нет своей техкарты');
      const weighed = await rpc(owner).products.save({ name: 'Курага', price: 60000, byWeight: true, trackStock: false });
      assert.equal((await asApi(rpc(owner).products.saveRecipe({ id: weighed.id, items: [{ ingredientId: egg.id, qty: 1 }] }))).status, 400, 'на вес техкарты нет');
      assert.equal((await asApi(rpc(owner).products.save({ id: plov.id, name: 'Плов (техкарта)', price: 35000, byWeight: true }))).data.field, 'byWeight');

      // В списке: состав, себестоимость из продуктов, своего остатка у блюда нет; сырьё помечено
      let list = await rpc(owner).products.list();
      const pl = list.find((x: any) => x.id === plov.id)!;
      assert.equal(pl.costPrice, 11300);
      assert.equal(pl.trackStock, false);
      assert.equal(pl.recipe!.items.length, 3);
      assert.equal(list.find((x: any) => x.id === rice.id)!.forSale, false);
      assert.ok(!(await rpc().products.top({ limit: 24 })).some((x: any) => x.id === rice.id), 'сырья нет в быстрых товарах');

      // Касса: сырьё не продать; 2 плова списывают 300 г риса, 200 г мяса, 2 яйца
      assert.equal((await asApi(rpc().sales.create({ items: [{ productId: rice.id, qty: 100 }], settlement: { payments: [{ method: 'cash', amount: 0 }] } }))).status, 400);
      const before = await report(owner, {});
      const sale = await rpc().sales.create({ items: [{ productId: plov.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 70000 }] } });
      assert.deepEqual([await stock(rice.id), await stock(meat.id), await stock(egg.id)], [4700, 2800, 28]);
      const line = (await pool.query('SELECT unit_cost FROM sale_items WHERE sale_id = $1', [sale.id])).rows[0];
      assert.equal(line.unit_cost, 11300);
      const after = await report(owner, {});
      assert.equal(after.directions.cogs - before.directions.cogs, 22600);
      const moves = (await pool.query(`SELECT comment FROM stock_moves WHERE sale_id = $1 AND product_id = $2`, [sale.id, rice.id])).rows;
      assert.match(moves[0].comment, /Техкарта «Плов \(техкарта\)» × 2/);

      // Удалили чек — продукты вернулись
      await rpc(admin).sales.remove({ id: sale.id, reason: 'ошибка' });
      assert.deepEqual([await stock(rice.id), await stock(meat.id), await stock(egg.id)], [5000, 3000, 30]);

      // Кафе: сырьё в заказ не добавить; оплата заказа списывает продукты. Кухня не встаёт, если продукта не хватает
      const o = await rpc(admin).cafe.orders.open({});
      assert.equal((await asApi(rpc(admin).cafe.orders.addItem({ id: o.id, productId: egg.id }))).status, 400);
      await rpc(admin).cafe.orders.addItem({ id: o.id, productId: plov.id, qty: 31 });
      await rpc(admin).cafe.orders.send({ id: o.id });
      await rpc(admin).cafe.orders.pay({ id: o.id, payRest: 'cash' });
      assert.equal(await stock(egg.id), -1, 'яиц не хватило — ушли в минус, а не остановили кассу');
      assert.equal(await stock(rice.id), 5000 - 31 * 150);
      list = await rpc(owner).products.list();
      assert.equal(list.find((x: any) => x.id === egg.id)!.outOfStock, true);

      // Техкарту убрали — блюдо снова обычный товар
      const cleared = await rpc(owner).products.saveRecipe({ id: plov.id, items: [] });
      assert.equal(cleared.items.length, 0);
      // Продукт из техкарты не удаляется физически — скрывается
      const del = await rpc(owner).products.remove({ id: meat.id });
      assert.equal(del.hidden, true);
    } finally {
      await setModules(oldModules);
    }
  });

  test(600, 'ревизия склада: считают кассиры, проводит админ, продажи во время ревизии не искажают итог', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const biz = await rpc(owner).settings.business();
    if (biz.separateWarehouse) await rpc(owner).settings.saveBusiness({ ...biz, separateWarehouse: false });
    const stock = async (id: number) => (await rpc(owner).products.list()).find((x: any) => x.id === id)!.stockQty;
    // Отдельная категория, чтобы ревизия не задела товары других тестов
    const cat = 'Ревизия-тест';
    const juice = await rpc(owner).products.save({ name: 'Сок яблочный', price: 9000, costPrice: 6000, trackStock: true, stockQty: 20, category: cat });
    const nuts = await rpc(owner).products.save({ name: 'Фисташки', price: 120000, costPrice: 90000, byWeight: true, trackStock: true, stockQty: 2000, category: cat });
    const gum = await rpc(owner).products.save({ name: 'Жвачка мята', price: 3000, costPrice: 1500, trackStock: true, stockQty: 10, category: cat });

    assert.equal((await asApi(rpc(owner).products.counts.start({ category: cat }))).status, 403, 'владелец товар не двигает');
    const c = await rpc().products.counts.start({ category: cat, note: 'Конец месяца' });
    assert.equal(c.status, 'open');
    assert.equal(c.items.length, 3);
    assert.equal((await asApi(rpc().products.counts.start({ category: cat }))).data.code, 'COUNT_OPEN', 'вторая открытая ревизия на баре — нельзя');

    // Сок: в системе 20, на полке 18 → недостача 2 × 6 000; фисташки: 2 000 г, насчитали 2 150 г → излишек 150 г × 90 000/кг
    const r1 = await rpc().products.counts.setItem({ id: c.id, productId: juice.id, countedQty: 18 });
    assert.equal(r1.expectedQty, 20);
    await rpc(admin).products.counts.setItem({ id: c.id, productId: nuts.id, countedQty: 2150 });
    // Жвачку сначала отметили, потом сняли отметку — её не трогаем
    await rpc().products.counts.setItem({ id: c.id, productId: gum.id, countedQty: 3 });
    await rpc().products.counts.setItem({ id: c.id, productId: gum.id, countedQty: null });

    // После подсчёта сок продолжают продавать: 3 штуки
    await rpc().sales.create({ items: [{ productId: juice.id, qty: 3 }], settlement: { payments: [{ method: 'cash', amount: 27000 }] } });
    assert.equal(await stock(juice.id), 17);

    const view = await rpc().products.counts.get({ id: c.id });
    assert.equal(view.countedItems, 2);
    assert.equal(view.items.find((i: any) => i.productId === gum.id)!.countedQty, null);

    assert.equal((await asApi(rpc().products.counts.finish({ id: c.id }))).status, 403, 'кассир не проводит');
    assert.equal((await asApi(rpc(owner).products.counts.finish({ id: c.id }))).status, 403, 'владелец не проводит');
    const done = await rpc(admin).products.counts.finish({ id: c.id });
    assert.equal(done.status, 'done');
    // 17 + (18 − 20) = 15: три проданных после подсчёта не «вернулись» и не потерялись
    assert.equal(await stock(juice.id), 15);
    assert.equal(await stock(nuts.id), 2150);
    assert.equal(await stock(gum.id), 10, 'непосчитанное не меняется');
    assert.equal(done.summary.changed, 2);
    assert.equal(done.shortageCost, 12000);
    assert.equal(done.surplusCost, 13500);
    const mv = (await pool.query(`SELECT qty_delta, kind, comment FROM stock_moves WHERE count_id = $1 AND product_id = $2`, [c.id, juice.id])).rows[0];
    assert.deepEqual([mv.qty_delta, mv.kind], [-2, 'revision']);
    assert.match(mv.comment, new RegExp(`Ревизия №${c.id}`));
    assert.equal((await asApi(rpc().products.counts.setItem({ id: c.id, productId: gum.id, countedQty: 1 }))).data.code, 'NOT_OPEN');
    assert.equal((await asApi(rpc(admin).products.counts.finish({ id: c.id }))).data.code, 'NOT_OPEN');

    // Новую можно начать и отменить; пустую — не провести
    const c2 = await rpc().products.counts.start({ category: cat });
    assert.equal((await asApi(rpc(admin).products.counts.finish({ id: c2.id }))).data.code, 'EMPTY');
    assert.equal((await rpc(admin).products.counts.cancel({ id: c2.id })).status, 'cancelled');
    const list = await rpc(owner).products.counts.list();
    assert.ok(list.find((x: any) => x.id === c.id && x.status === 'done' && x.changedItems === 2), 'владелец видит итог');
    assert.equal((await asApi(rpc().products.counts.start({ category: 'Нет такой' }))).data.code, 'EMPTY');
  });
  test(610, 'удаление товара: попавший в ревизию скрывается, а не падает; новый с вариантами удаляется насовсем', async () => {
    const cat = 'Удаление-тест';
    const counted = await rpc(admin).products.save({ name: 'Только в ревизии', price: 1000, trackStock: true, category: cat });
    const c = await rpc().products.counts.start({ category: cat });
    assert.ok(c.items.some((x: any) => x.productId === counted.id), 'товар без движений попал в ревизию');
    // Раньше: внешний ключ ревизии → 500
    assert.deepEqual(await rpc(admin).products.remove({ id: counted.id }), { ok: true, hidden: true });
    await rpc(admin).products.counts.cancel({ id: c.id });
    const plain = await rpc(admin).products.save({ name: 'С вариантами', price: 1000, category: cat });
    await rpc(admin).products.setOptions({ id: plain.id, options: [{ kind: 'add', name: 'Лёд' }] });
    assert.deepEqual(await rpc(admin).products.remove({ id: plain.id }), { ok: true, hidden: false });
    assert.equal((await pool.query('SELECT 1 FROM products WHERE id = $1', [plain.id])).rowCount, 0);
    assert.equal((await asApi(rpc(admin).products.remove({ id: plain.id }))).status, 404);
  });
}
