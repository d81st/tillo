import assert from 'node:assert/strict';
import { base, pool, owner, admin, rpc, report, asApi, authFn, setModules, test } from './kit.js';

/** Магазин и доставка */
export default function shopTests() {

  test(510, 'магазин: отрасль, штрихкод уникален, приход от поставщика с оплатой из кассы', async () => {
    const biz = await rpc(owner).settings.business();
    await rpc(owner).settings.saveBusiness({ ...biz, industry: 'shop' });
    assert.equal((await rpc(owner).auth.me()).industry, 'shop');
    try {
      const me = await rpc(owner).auth.me();
      await setModules([...new Set([...me.modules, 'bar', 'expenses', 'shifts'])]);
      // Штрихкод: второй продаваемый товар с тем же кодом не создать
      const a = await rpc(owner).products.save({ name: 'Кола 1л', price: 12000, costPrice: 8000, barcode: '4780001112223', trackStock: true, stockQty: 5 });
      const dup = await asApi(rpc(owner).products.save({ name: 'Кола копия', price: 12000, barcode: '4780001112223' }));
      assert.equal(dup.status, 409);
      assert.equal(dup.data.field, 'barcode');
      assert.match(dup.data.error, /Кола 1л/);
      const b = await rpc(owner).products.save({ name: 'Сахар 1кг', price: 15000, costPrice: 11000, unit: 'kg', trackStock: true, stockQty: 0 });
      assert.equal((await asApi(rpc(owner).products.save({ id: b.id, name: 'Сахар 1кг', price: 15000, barcode: '4780001112223' }))).data.field, 'barcode');
      // Скрытый товар код не держит
      const hidden = await rpc(owner).products.save({ name: 'Старый', price: 1000, barcode: '999000111', isActive: false });
      await rpc(owner).products.save({ name: 'Новый', price: 1000, barcode: '999000111' });
      void hidden;

      // Приход документом: остатки растут, закупочная цена обновляется
      const before = (await rpc(owner).products.list()).find((p: any) => p.id === a.id)!;
      const r = await rpc().products.receipts.create({
        supplier: 'ООО Напитки', items: [{ productId: a.id, qty: 24, unitCost: 8500 }, { productId: b.id, qty: 10, unitCost: 11500 }],
      });
      assert.equal(r.total, 24 * 8500 + 10 * 11500);
      const after = await rpc(owner).products.list();
      const pa = after.find((p: any) => p.id === a.id)!;
      assert.equal(pa.stockQty + (pa.warehouseQty ?? 0) - before.stockQty - (before.warehouseQty ?? 0), 24);
      assert.equal(pa.costPrice, 8500);
      assert.equal(after.find((p: any) => p.id === b.id)!.costPrice, 11500);
      // Оплата поставщику: кассиру без права на расходы — нельзя
      const noRight = await asApi(rpc().products.receipts.create({ items: [{ productId: a.id, qty: 1, unitCost: 8500 }], paidMethod: 'cash' }));
      assert.equal(noRight.status, 403);
      // Повтор товара в одном приходе — ошибка
      assert.equal((await asApi(rpc(admin).products.receipts.create({ items: [{ productId: a.id, qty: 1, unitCost: 1 }, { productId: a.id, qty: 2, unitCost: 1 }] }))).data.field, 'items');
      // Оплата из кассы — расход «Закупка» в открытой смене
      const shift = (await rpc().shifts.current()).shift;
      const paid = await asApi(rpc(admin).products.receipts.create({ supplier: 'Рынок', items: [{ productId: b.id, qty: 5, unitCost: 11000 }], paidMethod: 'cash' }));
      if (shift) {
        assert.equal(paid.status, 200);
        const exp = (await pool.query('SELECT amount, category, payment_method, shift_id FROM expenses WHERE id = $1', [paid.data.expenseId])).rows[0];
        assert.deepEqual([Number(exp.amount), exp.category, exp.payment_method, exp.shift_id], [55000, 'purchase', 'cash', shift.id]);
      } else {
        assert.equal(paid.data.code, 'NO_SHIFT');
      }
      const list = await rpc().products.receipts.list();
      assert.ok(list.some((x: any) => x.supplier === 'ООО Напитки' && x.items.length === 2 && x.itemsCount === 2));
      // Настройки бизнеса меняет и администратор, поэтому «сам за кассой» через них не включить — только settings.ownerWorks (ownerworks.ts)
      assert.equal((await rpc(owner).auth.me()).permissions.includes('bar.sell'), false);
      await rpc(owner).settings.saveBusiness({ ...biz, industry: 'shop', ownerWorks: true } as never);
      const ownerNow = await rpc(owner).auth.me();
      assert.ok(!ownerNow.permissions.includes('bar.sell') && !ownerNow.permissions.includes('shift.open'));
      const sale = await asApi(rpc(owner).sales.create({ items: [{ productId: a.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 12000 }] } }));
      assert.equal(sale.status, 403, 'владелец не продаёт');
    } finally {
      await rpc(owner).settings.saveBusiness({ ...biz, ownerWorks: false } as never);
    }
    assert.equal((await rpc(owner).auth.me()).permissions.includes('bar.sell'), false);
  });

  test(520, 'магазин: продажа на вес — цена за кг, остаток в граммах, себестоимость, приход и перевод на вес', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    // Яблоки на вес: 24 000 сум/кг, закупка 16 000/кг, на остатке 5 кг (в граммах)
    const ap = await rpc(owner).products.save({ name: 'Яблоки', price: 24000, costPrice: 16000, byWeight: true, unit: 'pcs', trackStock: true, stockQty: 5000, lowStockThreshold: 1000 });
    let p = (await rpc(owner).products.list()).find((x: any) => x.id === ap.id)!;
    assert.equal(p.byWeight, true);
    assert.equal(p.unit, 'kg', 'на вес — всегда килограммы');
    const loc = p.stockQty + (p.warehouseQty ?? 0);
    assert.equal(loc, 5000);
    if (p.warehouseQty) await rpc(owner).products.moveStock({ id: ap.id, kind: 'to_bar', qty: 5000 });

    // 0,450 кг × 24 000 = 10 800 сум; остаток −450 г
    const before = await report(owner, {});
    const sale = await rpc().sales.create({ items: [{ productId: ap.id, qty: 450 }], settlement: { payments: [{ method: 'cash', amount: 10800 }] } });
    assert.equal(Number(sale.total ?? (sale as any).sale?.total ?? 10800), 10800);
    const row = (await pool.query('SELECT amount, qty, qty_unit, unit_price FROM sale_items WHERE product_id = $1', [ap.id])).rows[0];
    assert.deepEqual([Number(row.amount), row.qty, row.qty_unit, row.unit_price], [10800, 450, 1000, 24000]);
    p = (await rpc(owner).products.list()).find((x: any) => x.id === ap.id)!;
    assert.equal(p.stockQty, 4550);
    // Себестоимость: 0,45 × 16 000 = 7 200 (а не 450 × 16 000)
    const after = await report(owner, {});
    assert.equal(after.directions.cogs - before.directions.cogs, 7200);
    // Больше, чем есть, не продать; сообщение — в килограммах
    const over = await asApi(rpc().sales.create({ items: [{ productId: ap.id, qty: 5000 }], settlement: { payments: [{ method: 'cash', amount: 120000 }] } }));
    assert.equal(over.data.code, 'OUT_OF_STOCK');
    assert.match(over.data.error, /4,55 кг/);
    // Штучный товар — не больше 99 за раз, даже если схема пропускает граммы
    const piece = await rpc(owner).products.save({ name: 'Жвачка', price: 1000, trackStock: false });
    assert.equal((await asApi(rpc().sales.create({ items: [{ productId: piece.id, qty: 150 }], settlement: { payments: [{ method: 'cash', amount: 150000 }] } }))).status, 400);

    // Приход 2,5 кг по 15 000/кг = 37 500 сум
    const rec = await rpc().products.receipts.create({ items: [{ productId: ap.id, qty: 2500, unitCost: 15000 }] });
    assert.equal(rec.total, 37500);

    // Обратно в штуки: граммы → килограммы (с округлением), и снова на вес
    await rpc(owner).products.save({ id: ap.id, name: 'Яблоки', price: 24000, costPrice: 15000, byWeight: false, unit: 'kg', trackStock: true, lowStockThreshold: 1 });
    p = (await rpc(owner).products.list()).find((x: any) => x.id === ap.id)!;
    assert.equal(p.stockQty + (p.warehouseQty ?? 0), 7, '7 050 г → 7 кг');
    await rpc(owner).products.save({ id: ap.id, name: 'Яблоки', price: 24000, costPrice: 15000, byWeight: true, trackStock: true, lowStockThreshold: 1000 });
    p = (await rpc(owner).products.list()).find((x: any) => x.id === ap.id)!;
    assert.equal(p.stockQty + (p.warehouseQty ?? 0), 7000);
  });

  test(530, 'магазин: возврат товара — частичный, на полку и в брак, деньги из кассы, отчёт и лимиты', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const tea = await rpc(owner).products.save({ name: 'Чай 100г', price: 10000, costPrice: 6000, trackStock: true, stockQty: 20 });
    const nuts = await rpc(owner).products.save({ name: 'Орехи', price: 80000, costPrice: 50000, byWeight: true, trackStock: true, stockQty: 3000 });
    const stock = async (id: number) => {
      const p = (await rpc(owner).products.list()).find((x: any) => x.id === id)!;
      return p.stockQty + (p.warehouseQty ?? 0);
    };
    const t0 = await stock(tea.id);
    const n0 = await stock(nuts.id);
    if ((await rpc(owner).products.list()).find((x: any) => x.id === tea.id)!.warehouseQty) {
      await rpc(owner).products.moveStock({ id: tea.id, kind: 'to_bar', qty: 20 });
      await rpc(owner).products.moveStock({ id: nuts.id, kind: 'to_bar', qty: 3000 });
    }
    // Чек: 3 чая (30 000) + 0,5 кг орехов (40 000) = 70 000
    const sale = await rpc().sales.create({ items: [{ productId: tea.id, qty: 3 }, { productId: nuts.id, qty: 500 }], settlement: { payments: [{ method: 'cash', amount: 70000 }] } });
    const saleId = sale.id ?? (sale as any).sale?.id ?? (await pool.query('SELECT MAX(id) AS id FROM sales')).rows[0].id;

    // Кассир по умолчанию возвраты не делает; администратор — может
    assert.equal((await asApi(rpc().sales.returnInfo({ id: saleId }))).status, 403);
    const info = await rpc(admin).sales.returnInfo({ id: saleId });
    assert.equal(info.blocker, null);
    const teaLine = info.items.find((i: any) => i.name === 'Чай 100г')!;
    const nutLine = info.items.find((i: any) => i.name === 'Орехи')!;
    assert.equal(nutLine.qtyUnit, 1000);
    // Найти чек по номеру и по товару
    assert.ok((await rpc(admin).sales.returnable({ q: `#${saleId}` })).some((x: any) => x.id === saleId));
    assert.ok((await rpc(admin).sales.returnable({ q: 'орех' })).some((x: any) => x.id === saleId));

    const before = await report(owner, {});
    const cashBefore = (await rpc().shifts.current()).shift!.expectedCash;
    // Без причины — нельзя; больше купленного — нельзя
    assert.equal((await asApi(rpc(admin).sales.createReturn({ id: saleId, items: [{ saleItemId: teaLine.id, qty: 1, restock: true }], method: 'cash', reason: '' }))).data.field, 'reason');
    assert.match((await asApi(rpc(admin).sales.createReturn({ id: saleId, items: [{ saleItemId: teaLine.id, qty: 4, restock: true }], method: 'cash', reason: 'Передумал' }))).data.error, /не больше 3/);

    // Возврат: 1 чай на полку (10 000) + 0,2 кг орехов в брак (16 000) = 26 000 наличными
    const r1 = await rpc(admin).sales.createReturn({ id: saleId, items: [{ saleItemId: teaLine.id, qty: 1, restock: true }, { saleItemId: nutLine.id, qty: 200, restock: false }],
      method: 'cash', reason: 'Передумал, орехи горькие', });
    assert.equal(r1.total, 26000);
    assert.equal(await stock(tea.id), t0 - 3 + 1, 'чай вернулся на полку');
    assert.equal(await stock(nuts.id), n0 - 500, 'брак на полку не вернулся');
    // Касса смены: минус 26 000; выручка −26 000; себестоимость −6 000 (только то, что на полке)
    assert.equal((await rpc().shifts.current()).shift!.expectedCash, cashBefore - 26000);
    const after = await report(owner, {});
    assert.equal(before.directions.barRevenue - after.directions.barRevenue, 26000);
    assert.equal(before.directions.cogs - after.directions.cogs, 6000);
    assert.equal(after.directions.returns - (before.directions.returns ?? 0), 26000);

    // Остаток чека: 2 чая и 0,3 кг — последние единицы возвращаются ровно на остаток суммы
    const r2 = await rpc(admin).sales.createReturn({ id: saleId, items: [{ saleItemId: teaLine.id, qty: 2, restock: true }, { saleItemId: nutLine.id, qty: 300, restock: true }], method: 'card', reason: 'Вернул всё', });
    assert.equal(r2.total, 20000 + 24000);
    assert.equal(r1.total + r2.total, 70000, 'вернули ровно сумму чека');
    assert.match((await asApi(rpc(admin).sales.createReturn({ id: saleId, items: [{ saleItemId: teaLine.id, qty: 1, restock: true }], method: 'cash', reason: 'Ещё' }))).data.error, /не больше 0/);
    // Чек с возвратом не удалить; в списке продаж видно, сколько вернули
    assert.equal((await asApi(rpc(admin).sales.remove({ id: saleId, reason: 'тест' }))).data.code, 'HAS_RETURNS');
    const listed = (await rpc(admin).sales.list({})).find((x: any) => x.id === saleId)!;
    assert.equal(listed.returned, 70000);
    assert.equal(listed.editable, false);
    const audit = (await pool.query(`SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'sale.return' AND entity_id = $1`, [saleId])).rows[0].n;
    assert.equal(audit, 2);
  });

  test(540, 'магазин: поставщики — приход в долг и частично, оплата долга, лимиты и права', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 500000 });
    const soap = await rpc(owner).products.save({ name: 'Мыло', price: 7000, costPrice: 4000, trackStock: true, stockQty: 0 });
    // Справочник: название уникально без учёта регистра; кассир не заводит
    const sup = await rpc(owner).suppliers.save({ name: 'Оптовик Чорсу', phone: '+998901234567' });
    assert.equal((await asApi(rpc(owner).suppliers.save({ name: 'оптовик чорсу' }))).data.field, 'name');
    assert.equal((await asApi(rpc().suppliers.save({ name: 'Кассирский' }))).status, 403);

    // Приход 100 шт × 4 000 = 400 000: оплачено сразу 150 000 наличными, остаток — долг
    const r1 = await rpc(admin).products.receipts.create({ supplierId: sup.id, items: [{ productId: soap.id, qty: 100, unitCost: 4000 }], paidMethod: 'cash', paidAmount: 150000 });
    assert.deepEqual([r1.total, r1.paid, r1.debt], [400000, 150000, 250000]);
    // Второй приход по названию поставщика (найдётся тот же) — целиком в долг
    const r2 = await rpc().products.receipts.create({ supplier: 'ОПТОВИК ЧОРСУ', items: [{ productId: soap.id, qty: 10, unitCost: 4000 }] });
    assert.equal(r2.supplierId, sup.id);
    let card = await rpc(owner).suppliers.card({ id: sup.id });
    assert.deepEqual([card.bought, card.paid, card.debt, card.receipts], [440000, 150000, 290000, 2]);
    assert.equal(card.receiptsList.find((x: any) => x.id === r1.id)!.paidAtReceipt, 150000);
    // Новое название — новый поставщик
    const r3 = await rpc().products.receipts.create({ supplier: 'Ферма Каримова', items: [{ productId: soap.id, qty: 1, unitCost: 4000 }] });
    assert.notEqual(r3.supplierId, sup.id);
    // Оплаченного больше суммы прихода не бывает
    assert.equal((await asApi(rpc(admin).products.receipts.create({ supplierId: sup.id, items: [{ productId: soap.id, qty: 1, unitCost: 4000 }], paidMethod: 'card', paidAmount: 5000 }))).data.field, 'paidAmount');

    // Оплата долга: кассиру без права на расходы и владельцу — нельзя; больше долга — нельзя
    assert.equal((await asApi(rpc(owner).suppliers.pay({ id: sup.id, amount: 1000, method: 'cash' }))).status, 403, 'владелец не платит из кассы');
    assert.equal((await asApi(rpc().suppliers.pay({ id: sup.id, amount: 1000, method: 'cash' }))).status, 403);
    assert.match((await asApi(rpc(admin).suppliers.pay({ id: sup.id, amount: 300000, method: 'cash' }))).data.error, /Больше долга/);
    const cashBefore = (await rpc().shifts.current()).shift!.expectedCash;
    const pay = await rpc(admin).suppliers.pay({ id: sup.id, amount: 90000, method: 'cash', note: 'первая часть' });
    assert.equal(pay.debt, 200000);
    assert.equal((await rpc().shifts.current()).shift!.expectedCash, cashBefore - 90000, 'наличные — из кассы смены');
    const exp = (await pool.query('SELECT amount, category, payment_method FROM expenses WHERE id = $1', [pay.expenseId])).rows[0];
    assert.deepEqual([Number(exp.amount), exp.category, exp.payment_method], [90000, 'purchase', 'cash']);
    // Список: долг поставщика и общий; кассир видит только названия
    const list = await rpc(owner).suppliers.list();
    assert.equal(list.suppliers.find((x: any) => x.id === sup.id)!.debt, 200000);
    assert.ok(list.totalDebt! >= 200000);
    const cashierList = await rpc().suppliers.list();
    assert.equal(cashierList.totalDebt, null);
    assert.equal(cashierList.suppliers[0].debt, undefined);

    // Удалили расход оплаты — оплата не считается, долг вернулся
    await pool.query('UPDATE expenses SET deleted_at = now() WHERE id = $1', [pay.expenseId]);
    card = await rpc(owner).suppliers.card({ id: sup.id });
    assert.equal(card.debt, 290000);
    assert.equal(card.payments.find((p: any) => p.id === pay.paymentId)!.cancelled, true);
    // Погасили весь долг — дальше платить нечего
    await rpc(admin).suppliers.pay({ id: sup.id, amount: 290000, method: 'card' });
    assert.equal((await asApi(rpc(admin).suppliers.pay({ id: sup.id, amount: 1, method: 'card' }))).data.code, 'NO_DEBT');
  });

  test(740, 'магазин: заказ поставщику становится приходом, раньше кончается — раньше списывается', async () => {
    const biz = await rpc(owner).settings.business();
    if (biz.separateWarehouse) await rpc(owner).settings.saveBusiness({ ...biz, separateWarehouse: false });
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const product = await rpc(owner).products.save({ name: 'Молоко-срок', price: 8000, costPrice: 5000, trackStock: true, stockQty: 0 });
    const supplier = await rpc(owner).suppliers.save({ name: 'Молочный двор' });
    const order = await rpc(owner).products.supplierOrders.create({
      supplierId: supplier.id,
      items: [
        { productId: product.id, qty: 2, unitCost: 5000, expiresOn: '2026-11-13' },
        { productId: product.id, qty: 3, unitCost: 5000, expiresOn: '2026-12-01' },
      ],
    });
    assert.equal(Number((await pool.query('SELECT stock_qty FROM products WHERE id = $1', [product.id])).rows[0].stock_qty), 0);
    const got = await rpc(admin).products.supplierOrders.receive({ id: order.id, paidMethod: null });
    assert.equal(got.itemsCount, 2);
    assert.equal(Number((await pool.query('SELECT stock_qty FROM products WHERE id = $1', [product.id])).rows[0].stock_qty), 5);
    await rpc(admin).sales.create({ items: [{ productId: product.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 16000 }] } });
    const left = await pool.query<{ expires_on: Date | string; qty: number }>(
      'SELECT expires_on, qty FROM product_batches WHERE product_id = $1 AND qty > 0 ORDER BY expires_on',
      [product.id],
    );
    assert.equal(left.rows.length, 1);
    const exp = left.rows[0].expires_on;
    assert.equal(exp instanceof Date ? exp.toISOString().slice(0, 10) : String(exp).slice(0, 10), '2026-12-01');
    assert.equal(Number(left.rows[0].qty), 3);
    const extra = await rpc(owner).products.supplierOrders.create({ supplierId: supplier.id, items: [{ productId: product.id, qty: 9, unitCost: 1000 }] });
    await rpc(owner).products.supplierOrders.cancel({ id: extra.id });
    assert.equal(Number((await pool.query('SELECT stock_qty FROM products WHERE id = $1', [product.id])).rows[0].stock_qty), 3);
  });

  test(850, 'магазин: заказ из Telegram-бота — каталог и корзина, остаток, доставка, уведомления клиенту и владельцу, отмена', async () => {
    const tgLib = await import('../core/telegram/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    }, 'tillo_test_bot');
    const hook = (u: object) =>
      fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() }, body: JSON.stringify({ update_id: 1, ...u }) });
    const CLIENT = 8801;
    const BOSS = 8802;
    const msg = (extra: object, id = CLIENT) => hook({ message: { message_id: 1, chat: { id, type: 'private' }, from: { id, first_name: 'Дильноза' }, ...extra } });
    const press = (data: string) => hook({ callback_query: { id: 'cb', from: { id: CLIENT, first_name: 'Дильноза' }, data, message: { message_id: 70, chat: { id: CLIENT, type: 'private' } } } });
    /** Экраны клиента (сообщения и их правки) — без того, что ушло владельцу */
    const screens = () => calls.filter((c) => c.method !== 'answerCallbackQuery' && c.body.text && Number(c.body.chat_id) === CLIENT);
    const lastText = () => String(screens().at(-1)?.body.text ?? '');
    const lastButtons = (): Array<{ text: string; callback_data: string }> => (screens().at(-1)?.body.reply_markup?.inline_keyboard ?? []).flat();
    const lastNote = () => String(calls.filter((c) => c.method === 'answerCallbackQuery').at(-1)?.body.text ?? '');
    const button = (re: RegExp) => {
      const b = lastButtons().find((x) => re.test(x.text));
      assert.ok(b, `нет кнопки ${re} среди: ${lastButtons().map((x) => x.text).join(' | ')}`);
      return b!.callback_data;
    };
    const to = (chat: number) => calls.filter((c) => c.method === 'sendMessage' && Number(c.body.chat_id) === chat).map((c) => String(c.body.text));
    const login = async (username: string, password: string) =>
      (await (await authFn('login', { username, password })).json()) as any;

    try {
      // Отдельный магазин со своим владельцем и администратором
      const root = (await login('root', 'root-password-1')).token;
      const c = await rpc(root).platform.createBusiness({ name: 'Маркет Бот', ownerUsername: 'botshop', ownerFullName: 'Шахзод', industry: 'shop' });
      const first = (await login('botshop', c.owner.tempPassword)).token;
      await rpc(first).auth.changePassword({ currentPassword: c.owner.tempPassword, newPassword: 'botshop-pass-1' });
      const boss = (await login('botshop', 'botshop-pass-1')).token as string;
      await rpc(boss).settings.onboarding({ name: 'Маркет Бот', industry: 'shop', modules: ['shop', 'bar', 'shifts', 'debts', 'telegram', 'delivery'] });
      const S = c.id as number;
      await rpc(boss).users.create({ username: 'botadm', password: 'botadm-pass-1', fullName: 'Админ', role: 'admin' });
      const adm = (await login('botadm', 'botadm-pass-1')).token as string;
      const cola = await rpc(boss).products.save({ name: 'Кола 1л', price: 12000, costPrice: 8000, category: 'Напитки', trackStock: true, stockQty: 3 });
      const chips = await rpc(boss).products.save({ name: 'Чипсы', price: 8000, category: 'Снеки', trackStock: false });
      await rpc(boss).products.save({ name: 'Сок', price: 9000, category: 'Напитки', trackStock: true, stockQty: 0 });
      await rpc(boss).products.save({ name: 'Сыр', price: 90000, category: 'Сыры', byWeight: true, trackStock: false });

      // Приём заказов включает тот, кто управляет настройками; ссылка ведёт в каталог этого магазина
      let st = await rpc(boss).shop.settings();
      assert.deepEqual([st.onlineOrders, st.telegramModule, st.deliveryModule, st.orderLink], [false, true, true, `https://t.me/tillo_test_bot?start=m${S}`]);
      await msg({ text: `/start m${S}` });
      assert.doesNotMatch(lastText(), /Маркет Бот/, 'пока приём заказов выключен, ссылка магазин не открывает');
      st = await rpc(boss).shop.saveSettings({ onlineOrders: true });
      assert.equal(st.onlineOrders, true);

      // Владелец подключил свой Telegram — ему придёт новый заказ
      const ownerLink = await rpc(boss).telegram.ownerLink();
      await msg({ text: `/start u${/start=u([0-9a-f]{32})$/.exec(ownerLink.url)![1]}` }, BOSS);

      // Клиент пришёл по ссылке: знакомство, номер — и сразу каталог только этого магазина
      await msg({ text: `/start m${S}` });
      assert.match(lastText(), /заказать в «Маркет Бот»/);
      await msg({ contact: { phone_number: '+998907770011', user_id: CLIENT, first_name: 'Дильноза' } });
      assert.match(lastText(), /Выберите раздел/);
      // Нет в наличии и весовое в каталог бота не попадают
      assert.deepEqual(lastButtons().map((b) => b.text).slice(0, 2), ['Напитки · 1', 'Снеки · 1']);

      // Товар добавляется нажатием; больше остатка не положить
      await press(button(/Напитки/));
      const addCola = button(/Кола 1л/);
      await press(addCola);
      assert.match(lastNote(), /Добавлено: Кола 1л/);
      await press(addCola);
      await press(addCola);
      assert.match(lastButtons()[0].text, /^✅ 3 × Кола 1л/);
      await press(addCola);
      assert.match(lastNote(), /только 3 шт/);
      await press(`o:${S}`);
      await press(button(/Снеки/));
      await press(button(/Чипсы/));
      // Корзина: минус убирает одну штуку, итог пересчитывается
      await press(`ok:${S}`);
      assert.match(lastText(), /Кола 1л — 3 ×/);
      await press(`om:${S}:${cola.id}`);
      assert.match(lastText(), /Кола 1л — 2 ×/);
      assert.match(lastText(), /Итого: <b>32[\s\u00a0\u202f]000 сум<\/b>/);

      // Доставка: бот ждёт адрес текстом, короткий не принимает
      await press(`of:${S}`);
      assert.match(lastText(), /Как получите заказ/);
      await press(`og:${S}:2`);
      assert.match(lastText(), /Напишите адрес/);
      await msg({ text: 'аб' });
      assert.match(lastText(), /подробнее/);
      await msg({ text: 'Чиланзар 5, дом 12, кв. 40' });
      assert.match(lastText(), /Проверьте заказ/);
      assert.match(lastText(), /доставка — Чиланзар 5, дом 12, кв. 40/);
      calls.length = 0;
      // Живые данные: запрос от бота идёт без сотрудника — экраны «Магазин» и «Доставка» бизнеса всё равно узнают о заказе
      const liveLib = await import('../core/live/index.js');
      const liveTopics: string[] = [];
      const liveSub = liveLib.subscribe(S, undefined, (ev) => liveTopics.push(...ev.topics));
      await press(`oy:${S}`);
      assert.match(lastNote(), /Заказ №\d+ принят/);
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(liveTopics.includes('shop') && liveTopics.includes('delivery'), `темы: ${liveTopics.join(', ')}`);

      // Заказ — обычный заказ «Магазина» с пометкой Telegram; остаток до оплаты не списан, корзина пуста
      let orders = await rpc(adm).shop.orders();
      assert.equal(orders.length, 1);
      const o1 = orders[0];
      assert.deepEqual([o1.source, o1.status, o1.fulfillment, o1.address, o1.customerName, o1.total], ['telegram', 'open', 'delivery', 'Чиланзар 5, дом 12, кв. 40', 'Дильноза', 32000]);
      assert.deepEqual(o1.items.map((i: any) => [i.name, i.qty]), [['Кола 1л', 2], ['Чипсы', 1]]);
      assert.equal(Number((await pool.query('SELECT COUNT(*) FROM telegram_carts WHERE chat_id = $1', [CLIENT])).rows[0].count), 0);
      assert.equal((await rpc(boss).products.list()).find((x: any) => x.id === cola.id)!.stockQty, 3);
      // Владельцу — новый заказ; клиенту — подтверждение
      assert.match(to(BOSS).join('\n'), new RegExp(`Новый заказ №${o1.id}`));
      assert.match(to(BOSS).join('\n'), /Доставка: Чиланзар 5/);
      assert.match(lastText(), new RegExp(`Заказ №${o1.id} принят`));

      // Оплата кассиром списывает склад, доставка идёт по шагам — клиент узнаёт о каждом
      await rpc(adm).shifts.open({ cashStart: 0 });
      await rpc(adm).shop.pay({ id: o1.id, method: 'cash' });
      assert.equal((await rpc(adm).delivery.orders()).find((x) => x.id === o1.id)?.deliveryStatus, 'ready', 'оплачен — ждёт курьера');
      await rpc(adm).delivery.advance({ id: o1.id });
      const done = await rpc(adm).delivery.advance({ id: o1.id });
      assert.equal(done.deliveryStatus, 'done');
      assert.equal((await asApi(rpc(adm).delivery.advance({ id: o1.id }))).data.code, 'NOT_ACTIVE', 'вручённый заказ дальше не двигается');
      assert.ok(!(await rpc(adm).delivery.orders()).some((x) => x.id === o1.id), 'вручённый — не в списке курьера');
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await rpc(boss).products.list()).find((x: any) => x.id === cola.id)!.stockQty, 1);
      const told = to(CLIENT).join('\n');
      assert.match(told, new RegExp(`Заказ №${o1.id} оплачен`));
      assert.match(told, /передан курьеру/);
      assert.match(told, /вручён/);
      await msg({ text: '📦 Мои заказы' });
      assert.match(lastText(), new RegExp(`№${o1.id} · Маркет Бот`));
      assert.match(lastText(), /📦 вручён/);

      // Самовывоз и отмена клиентом: пока заказ не оплачен
      await press(`oc:${S}:1:0`);
      await press(button(/Чипсы/));
      await press(`of:${S}`);
      await press(`og:${S}:1`);
      assert.match(lastText(), /заберу сам/);
      await press(`oy:${S}`);
      orders = await rpc(adm).shop.orders();
      const o2 = orders.find((x) => x.status === 'open')!;
      assert.deepEqual([o2.source, o2.fulfillment, o2.total], ['telegram', 'pickup', 8000]);
      await press('oo');
      await press(button(new RegExp(`Отменить №${o2.id}`)));
      liveTopics.length = 0;
      await press(`ozy:${S}:${o2.id}`);
      assert.match(lastNote(), /отменён/);
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(liveTopics.includes('shop'), `отмена клиентом — темы: ${liveTopics.join(', ')}`);
      liveSub.unsubscribe();
      const cancelled = (await rpc(adm).shop.orders()).find((x) => x.id === o2.id)!;
      assert.deepEqual([cancelled.status, cancelled.cancelReason], ['cancelled', 'Отменил клиент в Telegram']);
      // Чужой чат чужой заказ не отменит; оплаченный — тоже нельзя
      await press(`ozy:${S}:${o1.id}`);
      assert.match(lastNote(), /уже оплачен/);

      // Магазин отменил заказ — клиент узнаёт причину
      await press(`oc:${S}:1:0`);
      await press(button(/Чипсы/));
      await press(`of:${S}`);
      await press(`og:${S}:1`);
      await press(`oy:${S}`);
      const o3 = (await rpc(adm).shop.orders()).find((x) => x.status === 'open')!;
      calls.length = 0;
      await rpc(adm).shop.cancel({ id: o3.id, reason: 'Закончились чипсы' });
      await new Promise((r) => setTimeout(r, 300));
      assert.match(to(CLIENT).join('\n'), /отменён магазином\. Причина: Закончились чипсы/);

      // Заказ, собранный кассиром: самовывоз — сразу; доставка — только с адресом; весовой товар — на кассе
      const staff = await rpc(adm).shop.create({ customerName: 'Гость у прилавка', items: [{ productId: chips.id, qty: 2 }] });
      assert.deepEqual([staff.source, staff.status, staff.fulfillment, staff.total], ['staff', 'open', 'pickup', 16000]);
      assert.equal((await asApi(rpc(adm).shop.create({ items: [{ productId: chips.id, qty: 1 }], fulfillment: 'delivery' }))).data.field, 'address');
      assert.equal((await asApi(rpc(adm).shop.create({ items: [] }))).data.error, 'Добавьте товар');
      await rpc(adm).shop.cancel({ id: staff.id });

      // Товар раскупили, пока он лежал в корзине, — заказ не создаётся
      await press(`oc:${S}:0:0`);
      await press(button(/Кола 1л/));
      await rpc(boss).products.save({ id: cola.id, name: 'Кола 1л', price: 12000, category: 'Напитки', trackStock: true, isActive: false });
      await press(`of:${S}`);
      assert.match(lastNote(), /Корзина пуста/);
      assert.equal(chips.id > 0, true);

      // Выключили приём заказов — каталог из бота закрыт, кассиру настройка недоступна
      await rpc(boss).users.create({ username: 'botop', password: 'botop-pass-1', fullName: 'Кассир', role: 'operator' });
      const op = (await login('botop', 'botop-pass-1')).token as string;
      assert.equal((await asApi(rpc(op).shop.saveSettings({ onlineOrders: false }))).status, 403, 'кассир приём заказов не выключает');
      assert.equal((await rpc(op).shop.settings()).onlineOrders, true, 'но видит, включён ли он');
      await rpc(boss).shop.saveSettings({ onlineOrders: false });
      await press(`o:${S}`);
      assert.match(lastText(), /не принимает заказы/);
    } finally {
      tgLib.setTelegramSender(null, null);
    }
  });
}
