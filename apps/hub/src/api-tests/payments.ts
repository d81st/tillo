import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { base, pool, owner, admin, api, rpc, asApi, ok, setModules, age, test } from './kit.js';

/** Онлайн-оплата и чеки */
export default function paymentsTests() {

  test(800, 'онлайн-оплата по QR и фискальный чек: ключи мерчанта, тестовый провайдер, очередь с повторами', async () => {
    // Без подключения QR в кассе нет
    assert.equal((await rpc().payments.online.config()).on, false);
    assert.equal((await asApi(rpc().payments.online.create({ amount: 5000 }))).data.code, 'ONLINE_OFF');
    assert.equal((await asApi(rpc().payments.integrations.list())).status, 403, 'ключи провайдеров — у владельца и администратора');

    // Payme: ключи сохраняются зашифрованными; сохранить можно и выключенным
    assert.equal((await asApi(rpc(owner).payments.integrations.save({ kind: 'online', provider: 'payme', settings: {} }))).data.field, 'settings.merchantId');
    const pm = await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'payme', settings: { merchantId: 'm-123' }, secrets: { key: 'super-secret-key-1' }, isActive: false });
    assert.equal(pm.isActive, false);
    assert.equal(pm.secretsSet.key, true);
    assert.match(pm.hookUrl, /\/api\/public\/pay\/payme\/hook\/[A-Za-z0-9_-]{24}$/);
    const stored = (await pool.query(`SELECT secrets FROM integrations WHERE provider = 'payme'`)).rows[0].secrets as string;
    assert.ok(stored.startsWith('v1:') && !stored.includes('super-secret-key-1'), 'в базе ключ только зашифрованный');
    assert.ok(!JSON.stringify(await rpc(owner).payments.integrations.list()).includes('super-secret-key-1'), 'ключ не возвращается');
    // Повторное сохранение без ключа — прежний ключ остаётся
    assert.equal((await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'payme', settings: { merchantId: 'm-456' }, isActive: false })).secretsSet.key, true);
    assert.equal((await api('POST', '/public/pay/payme/hook/AAAAAAAAAAAAAAAAAAAAAAAA', {})).status, 404);
    assert.equal((await rpc().payments.online.config()).on, false);

    // Тестовый провайдер: QR → страница «банка» → оплачено → проводим в продаже
    await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'test' });
    assert.deepEqual(await rpc().payments.online.config(), { on: true, provider: 'test', title: 'Тестовая оплата', test: true });
    const prod = await rpc(owner).products.save({ name: 'QR-напиток', price: 12000, ikpu: '02202001001000000', trackStock: false });
    const sellOnline = (id: number, amount = 12000) =>
      asApi(rpc().sales.create({ items: [{ productId: prod.id, qty: 1 }], settlement: { payments: [{ method: 'online', amount, onlinePaymentId: id }] } }));
    const op = await rpc().payments.online.create({ amount: 12000, purpose: 'sale', description: 'Бар' });
    assert.equal(op.status, 'pending');
    assert.equal(op.test, true);
    const token = op.payUrl.split('/pay/test/')[1];
    assert.match(token, /^[A-Za-z0-9_-]{24}$/);
    assert.equal((await sellOnline(op.id)).data.code, 'ONLINE_NOT_PAID', 'пока гость не заплатил — провести нельзя');
    const page = await ok('GET', `/public/pay/test/${token}`);
    assert.equal(page.amount, 12000);
    assert.equal(page.status, 'pending');
    await ok('POST', `/public/pay/test/${token}/pay`);
    await ok('POST', `/public/pay/test/${token}/pay`); // повторное нажатие — не ошибка
    assert.equal((await rpc().payments.online.get({ id: op.id })).status, 'paid');
    assert.equal((await sellOnline(op.id, 11000)).data.field, 'payments', 'сумма не совпадает');
    assert.equal((await asApi(rpc().payments.online.cancel({ id: op.id }))).data.code, 'ONLINE_PAID');
    assert.equal((await rpc().payments.online.list({ state: "unused" })).some((x: any) => x.id === op.id), true, 'оплачено, но ещё не проведено');
    const sale = (await sellOnline(op.id)).data;
    assert.equal(sale.paymentMethod, 'online');
    assert.equal((await rpc().payments.online.get({ id: op.id })).used, true);
    assert.equal((await sellOnline(op.id)).data.code, 'ONLINE_USED', 'одна оплата — один расчёт');
    const payRow = (await pool.query(`SELECT method, amount FROM payments WHERE sale_id = $1`, [sale.id])).rows[0];
    assert.deepEqual({ method: payRow.method, amount: Number(payRow.amount) }, { method: 'online', amount: 12000 });
    // Гость отказался; чужую заявку кассир по ссылке не проведёт
    const op2 = await rpc().payments.online.create({ amount: 5000 });
    await ok('POST', `/public/pay/test/${op2.payUrl.split('/pay/test/')[1]}/decline`);
    assert.equal((await rpc().payments.online.get({ id: op2.id })).status, 'cancelled');
    assert.equal((await asApi(rpc().payments.online.create({ amount: 500 }))).data.field, 'amount');
    // Удалили чек — оплату надо вернуть гостю: заявка снова в «не проведённых»
    await rpc(admin).sales.remove({ id: sale.id, reason: 'Ошибка' });
    assert.equal((await rpc().payments.online.list({ state: "unused" })).find((x: any) => x.id === op.id)?.voided, true);

    // Фискальный чек: тестовая касса, ИКПУ — 17 цифр
    const pay = await import('../core/payments/index.js');
    assert.equal((await asApi(rpc(owner).payments.integrations.save({ kind: 'fiscal', provider: 'test', settings: { serviceIkpu: '123' } }))).data.field, 'settings.serviceIkpu');
    const ikpu = { serviceIkpu: '10305001001000000', goodsIkpu: '02202001001000099' };
    await rpc(owner).payments.integrations.save({ kind: 'fiscal', provider: 'test', settings: ikpu });
    const plain = await rpc(owner).products.save({ name: 'Без ИКПУ', price: 3000, trackStock: false });
    const s2 = await rpc().sales.create({ items: [{ productId: prod.id, qty: 2 }, { productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 20000 }, { method: 'card', amount: 7000 }] } });
    await pay.processFiscalQueue();
    let receipts = await rpc(owner).payments.fiscal.receipts({});
    const r2 = receipts.find((r: any) => r.saleId === s2.id && r.kind === 'sale')!;
    assert.equal(r2.status, 'done');
    assert.match(r2.fiscalSign, /^TEST-/);
    assert.deepEqual([r2.total, r2.cash, r2.cashless], [27000, 20000, 7000]);
    const lines = (await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [r2.id])).rows[0].lines;
    assert.deepEqual(lines.map((l: any) => [l.name, l.ikpu, l.qty, l.amount]), [['QR-напиток', '02202001001000000', 2, 24000], ['Без ИКПУ', '02202001001000099', 1, 3000]]);
    // Время клуба — одной строкой с ИКПУ услуг
    const st = await rpc(owner).club.stations.save({ name: 'Чек-точка', hourlyRate: 60000 });
    const ses = await rpc().club.sessions.start({ stationId: st.id });
    await age(ses.id, 30);
    await rpc().club.sessions.close({ id: ses.id, payRest: 'card' });
    await pay.processFiscalQueue();
    const rs = (await rpc(owner).payments.fiscal.receipts({})).find((r: any) => r.ref?.type === 'session' && r.ref.id === ses.id)!;
    assert.equal(rs.status, 'done');
    assert.equal((await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [rs.id])).rows[0].lines[0].ikpu, '10305001001000000');

    // Касса не отвечает: чек ждёт повтора, оплата проведена
    await rpc(owner).payments.integrations.save({ kind: 'fiscal', provider: 'test', settings: { ...ikpu, simulate: 'fail' } });
    const s3 = await rpc().sales.create({ items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    await pay.processFiscalQueue();
    let r3 = (await rpc(owner).payments.fiscal.receipts({ status: "pending" })).find((r: any) => r.saleId === s3.id)!;
    assert.equal(r3.attempts, 1);
    assert.match(r3.error, /не отвечает/);
    assert.ok(new Date(r3.nextTryAt!).getTime() > Date.now(), 'следующая попытка — позже');
    assert.equal((await rpc(owner).payments.fiscal.summary()).pending >= 1, true);
    await rpc(owner).payments.integrations.save({ kind: 'fiscal', provider: 'test', settings: ikpu });
    r3 = await rpc(owner).payments.fiscal.retry({ id: r3.id });
    assert.equal(r3.status, 'done');
    assert.equal((await asApi(rpc(owner).payments.fiscal.retry({ id: r3.id }))).data.code, 'NOT_RETRYABLE');

    // Возврат части товара — чек возврата по возвращённой позиции; удаление пробитого чека — отмена
    const item = (await pool.query('SELECT id FROM sale_items WHERE sale_id = $1 AND product_id = $2', [s2.id, prod.id])).rows[0].id;
    await rpc(admin).sales.createReturn({ id: s2.id, items: [{ saleItemId: item, qty: 1, restock: true }], method: 'card', reason: 'Не тот вкус' });
    const s4 = await rpc().sales.create({ items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    await pay.processFiscalQueue();
    await rpc(admin).sales.remove({ id: s4.id, reason: 'Ошибка' });
    // Удалили до отправки — чек не уходит
    const s5 = await rpc().sales.create({ items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    await rpc(admin).sales.remove({ id: s5.id, reason: 'Ошибка' });
    await pay.processFiscalQueue();
    receipts = await rpc(owner).payments.fiscal.receipts({});
    const ret = receipts.find((r: any) => r.saleId === s2.id && r.kind === 'refund')!;
    assert.deepEqual([ret.status, ret.total, ret.cash, ret.cashless], ['done', 12000, 0, 12000]);
    const refundLines = (await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [ret.id])).rows[0].lines;
    assert.deepEqual(refundLines.map((l: any) => [l.ikpu, l.qty, l.amount]), [['02202001001000000', 1, 12000]]);
    assert.equal(receipts.find((r: any) => r.saleId === s4.id && r.kind === 'refund')?.status, 'done');
    assert.equal(receipts.find((r: any) => r.saleId === s5.id && r.kind === 'sale')?.status, 'cancelled');
    assert.equal(receipts.some((r: any) => r.saleId === s5.id && r.kind === 'refund'), false);
    // Погашение долга: долговая часть в чек продажи не входит — чек на неё пробивается, когда клиент платит
    await setModules([...(await rpc(owner).auth.me()).modules, 'debts']);
    const debtor = { customerName: 'Чек Должник', phone: '+998901119900' };
    await rpc(admin).sales.create({ items: [{ productId: plain.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 1000 }], debt: debtor } });
    await rpc(admin).sales.create({ items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [], debt: debtor } });
    await pay.processFiscalQueue();
    const debtorId = (await pool.query(`SELECT id FROM customers WHERE business_id = 1 AND phone = '+998901119900'`)).rows[0].id as number;
    const debtReceipts = async () => (await rpc(owner).payments.fiscal.receipts({})).filter((r: any) => r.source === 'debt' || r.title === 'Отмена погашения долга');
    const debtPayments = async () =>
      (await pool.query(`SELECT p.id, p.amount FROM payments p JOIN debts d ON d.id = p.debt_id WHERE p.source = 'debt' AND d.customer_id = $1 AND p.voided_at IS NULL ORDER BY p.id`, [debtorId])).rows;
    assert.equal((await debtReceipts()).length, 0, 'пока клиент не платил, чека на долг нет');
    // Одно погашение закрыло первый долг и часть второго — чек один, на всю сумму
    await rpc(admin).debts.pay({ id: debtorId, amount: 6000, method: 'cash' });
    let dp = await debtPayments();
    assert.deepEqual(dp.map((x: any) => Number(x.amount)), [5000, 1000]);
    let dr = await debtReceipts();
    assert.deepEqual([dr.length, dr[0].status, dr[0].title, dr[0].total, dr[0].cash], [1, 'pending', 'Погашение долга', 6000, 6000]);
    // Часть отменили до отправки — чек уменьшается, а не уходит с лишними деньгами
    await rpc(admin).debts.voidPayment({ id: dp[1].id, reason: 'Ошиблись суммой' });
    await pay.processFiscalQueue();
    dr = await debtReceipts();
    assert.deepEqual([dr.length, dr[0].status, dr[0].total, dr[0].cash, dr[0].cashless], [1, 'done', 5000, 5000, 0]);
    const debtLine = (await pool.query('SELECT lines FROM fiscal_receipts WHERE id = $1', [dr[0].id])).rows[0].lines[0];
    assert.deepEqual([debtLine.name, debtLine.ikpu, debtLine.amount], ['Погашение долга', '10305001001000000', 5000]);
    // Отменили уже пробитое погашение — чек возврата на ту же сумму
    await rpc(admin).debts.voidPayment({ id: dp[0].id, reason: 'Вернули деньги' });
    await pay.processFiscalQueue();
    dr = await debtReceipts();
    const debtRefund = dr.find((r: any) => r.kind === 'refund')!;
    assert.deepEqual([dr.length, debtRefund.status, debtRefund.total, debtRefund.cash], [2, 'done', 5000, 5000]);
    // Погашение отменили целиком до отправки — чек не уходит
    await rpc(admin).debts.pay({ id: debtorId, amount: 3000, method: 'card' });
    dp = await debtPayments();
    for (const x of dp) await rpc(admin).debts.voidPayment({ id: x.id, reason: 'Не та карта' });
    await pay.processFiscalQueue();
    dr = await debtReceipts();
    assert.deepEqual(dr.map((r: any) => r.status).sort(), ['cancelled', 'done', 'done']);

    // Кассир видеть очередь чеков не может
    assert.equal((await asApi(rpc().payments.fiscal.receipts({}))).status, 403);

    // Отключили — касса снова без QR и без чеков
    await rpc(owner).payments.integrations.remove({ kind: 'online' });
    await rpc(owner).payments.integrations.remove({ kind: 'fiscal' });
    assert.equal((await rpc().payments.online.config()).on, false);
    const before = Number((await pool.query('SELECT COUNT(*) FROM fiscal_receipts')).rows[0].count);
    await rpc().sales.create({ items: [{ productId: plain.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 3000 }] } });
    assert.equal(Number((await pool.query('SELECT COUNT(*) FROM fiscal_receipts')).rows[0].count), before);
    const list = await rpc(owner).products.list();
    assert.equal(list.find((x: { id: number; ikpu: string }) => x.id === prod.id)!.ikpu, '02202001001000000');
  });

  test(810, 'Payme и Click: уведомления провайдеров — проверка, создание, проведение, отмена, подпись, повторы', async () => {
    const raw = async (path: string, init: RequestInit) => {
      const res = await fetch(base + path, init);
      return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
    };

    /* ---------- Payme Merchant API ---------- */
    const pm = await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'payme', settings: { merchantId: 'm-777', accountField: 'order_id' }, secrets: { key: 'payme-key-1', testKey: 'payme-test-1' } });
    assert.equal(pm.isActive, true);
    const pmHook = new URL(pm.hookUrl).pathname.replace(/^\/api/, '');
    const payme = (method: string, params: object, key: string | null = 'payme-key-1') =>
      raw(pmHook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Basic ' + Buffer.from(`Paycom:${key}`).toString('base64') } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 42, method, params }),
      });
    const order = await rpc().payments.online.create({ amount: 15000, description: 'Payme-проверка' });
    assert.match(order.payUrl, /^https:\/\/checkout\.paycom\.uz\//);
    assert.equal(Buffer.from(order.payUrl.split('/').pop()!, 'base64').toString(), `m=m-777;ac.order_id=${order.id};a=1500000`);
    const acc = { order_id: String(order.id) };

    // Без ключа и с чужим ключом — отказ; ответ всегда HTTP 200, ошибка — в поле error
    let r = await payme('CheckPerformTransaction', { amount: 1500000, account: acc }, null);
    assert.deepEqual([r.status, r.data.error.code, r.data.id], [200, -32504, 42]);
    assert.equal((await payme('CheckPerformTransaction', { amount: 1500000, account: acc }, 'wrong')).data.error.code, -32504);
    assert.equal((await payme('NoSuchMethod', {})).data.error.code, -32601);
    // Ключ песочницы тоже принимается
    assert.deepEqual((await payme('CheckPerformTransaction', { amount: 1500000, account: acc }, 'payme-test-1')).data.result, { allow: true });
    assert.equal((await payme('CheckPerformTransaction', { amount: 1400000, account: acc })).data.error.code, -31001, 'сумма не та');
    assert.equal((await payme('CheckPerformTransaction', { amount: 1500000, account: { order_id: '999999' } })).data.error.code, -31050);

    const t0 = Date.now();
    r = await payme('CreateTransaction', { id: 'pm-tx-1', time: t0, amount: 1500000, account: acc });
    assert.deepEqual([r.data.result.state, r.data.result.transaction], [1, String(order.id)]);
    const created = r.data.result.create_time;
    // Повтор того же — тот же ответ; другая транзакция по этой заявке — нельзя
    assert.equal((await payme('CreateTransaction', { id: 'pm-tx-1', time: t0, amount: 1500000, account: acc })).data.result.create_time, created);
    assert.equal((await payme('CreateTransaction', { id: 'pm-tx-2', time: t0, amount: 1500000, account: acc })).data.error.code, -31052);
    assert.equal((await payme('CheckPerformTransaction', { amount: 1500000, account: acc })).data.error.code, -31052);
    assert.deepEqual((await payme('CheckTransaction', { id: 'pm-tx-1' })).data.result, { create_time: created, perform_time: 0, cancel_time: 0, transaction: String(order.id), state: 1, reason: null });

    r = await payme('PerformTransaction', { id: 'pm-tx-1' });
    assert.equal(r.data.result.state, 2);
    const performed = r.data.result.perform_time;
    assert.equal((await payme('PerformTransaction', { id: 'pm-tx-1' })).data.result.perform_time, performed, 'повтор проведения — тот же ответ');
    assert.equal((await rpc().payments.online.get({ id: order.id })).status, 'paid');
    // Проведена в расчёте — Payme отменить её не может, возврат клуб делает сам
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const paidProduct = await rpc(owner).products.save({ name: 'Payme-напиток', price: 15000, trackStock: false });
    const paidSale = await rpc().sales.create({ items: [{ productId: paidProduct.id, qty: 1 }], settlement: { payments: [{ method: 'online', amount: 15000, onlinePaymentId: order.id }] } });
    assert.equal((await payme('CancelTransaction', { id: 'pm-tx-1', reason: 5 })).data.error.code, -31007);
    assert.equal((await payme('PerformTransaction', { id: 'nope' })).data.error.code, -31003);
    // Оплаченную заявку второй раз не оплатить
    assert.equal((await payme('CheckPerformTransaction', { amount: 1500000, account: acc })).data.error.code, -31051);

    // Кассир отменил QR, пока гость подтверждал: Payme получает отказ и деньги не списывает — иначе они пропали бы
    const late = await rpc().payments.online.create({ amount: 6000 });
    await payme('CreateTransaction', { id: 'pm-tx-late', time: Date.now(), amount: 600000, account: { order_id: String(late.id) } });
    await rpc().payments.online.cancel({ id: late.id });
    assert.equal((await payme('PerformTransaction', { id: 'pm-tx-late' })).data.error.code, -31008);
    assert.equal((await payme('CancelTransaction', { id: 'pm-tx-late', reason: 3 })).data.result.state, -1);
    assert.equal((await rpc().payments.online.get({ id: late.id })).status, 'cancelled');

    // Чек удалили: оплата свободна — её проводят снова, один раз
    const unusedIds = async () => (await rpc().payments.online.list({ state: 'unused' })).map((o) => o.id);
    await rpc(admin).sales.remove({ id: paidSale.id, reason: 'Ошибка' });
    assert.ok((await unusedIds()).includes(order.id));
    const again = { items: [{ productId: paidProduct.id, qty: 1 }], settlement: { payments: [{ method: 'online' as const, amount: 15000, onlinePaymentId: order.id }] } };
    const second = await rpc().sales.create(again);
    assert.equal((await asApi(rpc().sales.create(again))).data.code, 'ONLINE_USED');
    assert.equal((await asApi(rpc(admin).payments.online.refunded({ id: order.id }))).data.code, 'ONLINE_USED');

    // Оплачено, но не проведено: возврат в кабинете Payme закрывает заявку сам; другому провайдеру — отметка человека
    const idle = await rpc().payments.online.create({ amount: 8000 });
    await payme('CreateTransaction', { id: 'pm-tx-idle', time: Date.now(), amount: 800000, account: { order_id: String(idle.id) } });
    await payme('PerformTransaction', { id: 'pm-tx-idle' });
    assert.ok((await unusedIds()).includes(idle.id));
    r = await payme('CancelTransaction', { id: 'pm-tx-idle', reason: 5 });
    assert.equal(r.data.result.state, -2);
    assert.equal((await payme('CancelTransaction', { id: 'pm-tx-idle', reason: 5 })).data.result.cancel_time, r.data.result.cancel_time, 'повтор — тот же ответ');
    await rpc(admin).sales.remove({ id: second.id, reason: 'Ошибка' });
    assert.equal((await asApi(rpc().payments.online.refunded({ id: order.id }))).status, 403, 'отмечает не кассир');
    await rpc(admin).payments.online.refunded({ id: order.id, note: 'наличными' });
    assert.deepEqual((await unusedIds()).filter((x) => x === order.id || x === idle.id), []);

    // Отмена до проведения
    const order2 = await rpc().payments.online.create({ amount: 5000 });
    await payme('CreateTransaction', { id: 'pm-tx-3', time: Date.now(), amount: 500000, account: { order_id: String(order2.id) } });
    r = await payme('CancelTransaction', { id: 'pm-tx-3', reason: 3 });
    assert.equal(r.data.result.state, -1);
    assert.equal((await payme('CancelTransaction', { id: 'pm-tx-3', reason: 3 })).data.result.cancel_time, r.data.result.cancel_time);
    assert.equal((await payme('PerformTransaction', { id: 'pm-tx-3' })).data.error.code, -31008);
    assert.equal((await rpc().payments.online.get({ id: order2.id })).status, 'cancelled');
    assert.equal((await payme('CheckTransaction', { id: 'pm-tx-3' })).data.result.reason, 3);

    // Сверка за период
    const st = await payme('GetStatement', { from: t0 - 1000, to: Date.now() + 1000 });
    assert.deepEqual(st.data.result.transactions.map((x: any) => [x.id, x.amount, x.state, x.account.order_id]), [
      ['pm-tx-1', 1500000, 2, String(order.id)], ['pm-tx-late', 600000, -1, String(late.id)], ['pm-tx-idle', 800000, -2, String(idle.id)], ['pm-tx-3', 500000, -1, String(order2.id)],
    ]);
    // Две кассы сразу: пока первая проводит оплату (её транзакция ещё открыта), вторая с той же оплатой ждёт — и получает отказ,
    // а «Вернули гостю» не закрывает уже проведённое. Ответ «свободна» из снимка до ожидания замка провёл бы деньги дважды
    for (const second of ['sale', 'refunded', 'payme'] as const) {
      const twice = await rpc().payments.online.create({ amount: 15000 });
      await payme('CreateTransaction', { id: `pm-race-${second}`, time: Date.now(), amount: 1500000, account: { order_id: String(twice.id) } });
      await payme('PerformTransaction', { id: `pm-race-${second}` });
      const first = await pool.connect();
      try {
        await first.query('BEGIN');
        await first.query('SELECT 1 FROM online_payments WHERE id = $1 FOR UPDATE', [twice.id]);
        const pay = await first.query(
          `INSERT INTO payments (business_id, created_by, shift_id, method, amount, source, kind)
           SELECT business_id, created_by, shift_id, method, amount, source, kind FROM payments WHERE id = (SELECT payment_id FROM online_payments WHERE id = $1) RETURNING id`,
          [order.id],
        );
        await first.query('UPDATE online_payments SET payment_id = $2 WHERE id = $1', [twice.id, pay.rows[0].id]);
        const late = second === 'payme'
          ? payme('CancelTransaction', { id: `pm-race-${second}`, reason: 5 }).then((x) => x.data.error?.code)
          : asApi(second === 'sale'
              ? rpc().sales.create({ items: [{ productId: paidProduct.id, qty: 1 }], settlement: { payments: [{ method: 'online', amount: 15000, onlinePaymentId: twice.id }] } })
              : rpc(admin).payments.online.refunded({ id: twice.id })).then((x) => x.data.code);
        await new Promise((r) => setTimeout(r, 300));
        await first.query('COMMIT');
        assert.equal(await late, second === 'payme' ? -31007 : 'ONLINE_USED', `одна оплата по QR — один расчёт (${second})`);
      } finally {
        first.release();
      }
    }
    // Уведомления от имени чужого бизнеса по нашему адресу не пройдут: ключ свой у каждого бизнеса
    assert.equal((await raw('/public/pay/payme/hook/AAAAAAAAAAAAAAAAAAAAAAAA', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 404);

    /* ---------- Click Shop API ---------- */
    const ck = await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'click', settings: { serviceId: '1001', merchantId: '2002' }, secrets: { secretKey: 'click-secret-1' } });
    const ckHook = new URL(ck.hookUrl).pathname.replace(/^\/api/, '');
    const md5 = (x: string) => createHash('md5').update(x).digest('hex');
    const corder = await rpc().payments.online.create({ amount: 20000, description: 'Click-проверка' });
    assert.match(corder.payUrl, new RegExp(`^https://my\\.click\\.uz/services/pay\\?service_id=1001&merchant_id=2002&amount=20000&transaction_param=${corder.id}$`));
    const click = (f: Record<string, string>, secret = 'click-secret-1') => {
      const fields: Record<string, string> = { click_trans_id: '5551', service_id: '1001', click_paydoc_id: '9001', merchant_trans_id: String(corder.id), amount: '20000.00', error: '0', error_note: 'Success', sign_time: '2026-11-17 08:00:00', ...f };
      const signed = [fields.click_trans_id, fields.service_id, secret, fields.merchant_trans_id, ...(fields.action === '1' ? [fields.merchant_prepare_id] : []), fields.amount, fields.action, fields.sign_time].join('');
      return raw(ckHook, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ sign_string: md5(signed), ...fields }).toString() });
    };
    assert.equal((await click({ action: '0' }, 'wrong-secret')).data.error, -1, 'подпись не сходится');
    assert.equal((await click({ action: '0', amount: '19000.00' })).data.error, -2);
    assert.equal((await click({ action: '0', merchant_trans_id: '999999' })).data.error, -5);
    assert.equal((await click({ action: '7' })).data.error, -3);
    assert.equal((await click({ action: '0', service_id: '1002' })).data.error, -8, 'чужой сервис');
    r = await click({ action: '0' });
    assert.deepEqual([r.data.error, r.data.merchant_prepare_id, r.data.click_trans_id], [0, corder.id, 5551]);
    // Завершение с чужой подготовкой — нет такой транзакции
    assert.equal((await click({ action: '1', merchant_prepare_id: String(corder.id), click_trans_id: '5552' })).data.error, -6);
    r = await click({ action: '1', merchant_prepare_id: String(corder.id) });
    assert.deepEqual([r.data.error, r.data.merchant_confirm_id], [0, corder.id]);
    assert.equal((await rpc().payments.online.get({ id: corder.id })).status, 'paid');
    assert.equal((await click({ action: '1', merchant_prepare_id: String(corder.id) })).data.error, -4, 'повтор завершения — «уже оплачено»');
    assert.equal((await click({ action: '0' })).data.error, -4);

    // Click сообщил, что списать не удалось — заявка отменена
    const corder2 = await rpc().payments.online.create({ amount: 7000 });
    await click({ action: '0', click_trans_id: '6661', merchant_trans_id: String(corder2.id), amount: '7000' });
    r = await click({ action: '1', click_trans_id: '6661', merchant_trans_id: String(corder2.id), merchant_prepare_id: String(corder2.id), amount: '7000', error: '-5017', error_note: 'Недостаточно средств' });
    assert.equal(r.data.error, -9);
    assert.equal((await rpc().payments.online.get({ id: corder2.id })).status, 'cancelled');
    await rpc(owner).payments.integrations.remove({ kind: 'online' });
  });

  test(880, 'тестовая онлайн-оплата сама выключается через сутки — продлить можно повторным сохранением', async () => {
    await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'test' });
    assert.equal((await rpc().payments.online.config()).on, true);
    const v = (await rpc(owner).payments.integrations.list()).online!;
    assert.ok(v.testUntil && new Date(v.testUntil).getTime() > Date.now() + 23 * 3_600_000);
    await pool.query(`UPDATE integrations SET updated_at = now() - interval '25 hours' WHERE kind = 'online'`);
    assert.equal((await rpc().payments.online.config()).on, false);
    assert.equal((await asApi(rpc().payments.online.create({ amount: 5000 }))).data.code, 'ONLINE_OFF', 'тестовая оплата больше не выставляется');
    const off = (await rpc(owner).payments.integrations.list()).online!;
    assert.equal(off.isActive, false);
    assert.ok(off.testUntil, 'видно, что сутки теста прошли');
    await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'test' });
    assert.equal((await rpc().payments.online.config()).on, true, 'сохранили ещё раз — снова на сутки');
    await rpc(owner).payments.integrations.remove({ kind: 'online' });
  });

  test(890, 'публичная оплата: тестовую страницу с одного адреса часто не открыть, уведомления провайдеров не режутся', async () => {
    // Уведомления Payme/Click: 80 подряд с одного адреса — ни одного отказа по лимиту (отказ может отменить платёж)
    for (let i = 0; i < 80; i++) assert.equal((await api('POST', '/public/pay/payme/hook/AAAAAAAAAAAAAAAAAAAAAAAA', {})).status, 404);
    let limited = false;
    for (let i = 0; i < 80; i++) {
      const r = await api('GET', '/public/pay/test/AAAAAAAAAAAAAAAAAAAAAAAA');
      if (r.status === 429) {
        limited = true;
        assert.equal(r.data.code, 'RATE_LIMIT');
        break;
      }
      assert.equal(r.status, 404);
    }
    assert.equal(limited, true);
  });
}
