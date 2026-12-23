import assert from 'node:assert/strict';
import { evening } from './evening.js';
import { onlineEvening } from './evening.online.js';
import { tradeDay } from './evening.trades.js';
import { base, pool, rpcFails, test, type RpcFailure } from './kit.js';
import { newBusiness, type Till } from './money.kit.js';

/**
 * Деньги (учебник, глава 62): каждый тест — ошибка, найденная 23.12 чтением кода и случайными вечерами. У каждого свой чистый бизнес:
 * в кассе ровно то, что положил тест.
 */
export default function moneyTests() {
  const fail = async (p: Promise<unknown>) => p.then(() => null, (e: RpcFailure) => `${e.status} ${e.body.code ?? ''}`.trim());
  const till = async (t: Till) => {
    const s = (await t.admin.shifts.current()).shift!;
    return { cash: s.expectedCash, card: s.card.totalIn, revenue: s.revenue };
  };
  let guests = 0;
  const guest = async (t: Till) => (await t.a.customers.create({ name: `Гость ${++guests}`, phone: `+99893${String(1_000_000 + guests)}`, consent: true })).id;
  /** Сколько клиент должен по журналу — независимо от подсчёта остатка */
  const owes = async (id: number) => Number((await pool.query('SELECT COALESCE(SUM(amount), 0) AS s FROM debt_ledger WHERE customer_id = $1', [id])).rows[0].s);
  const cola = async (t: Till) => (await t.owner.products.save({ name: 'Кола', price: 10_000, category: 'Бар', costPrice: 6_000, stockQty: 500, trackStock: true })).id;
  const club = async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'stations', 'expenses']);
    await t.owner.settings.saveBusiness({ name: 'Клуб', phone: '', address: '', openTime: '10:00', closeTime: '02:00', creditLimitNormal: 100_000_000, creditLimitReliable: 100_000_000 });
    await t.a.shifts.open({ cashStart: 0 });
    let n = 0;
    const play = async (prepay?: unknown) =>
      (await t.a.club.sessions.start({ stationId: (await t.owner.club.stations.save({ name: `Стол ${++n}`, zone: '', hourlyRate: 60_000 })).id, mode: 'time', minutes: 60, prepay: prepay as never })).id;
    return { t, play };
  };
  const inDebt = (customerId: number) => ({ payments: [], debt: { customerId } });

  test(861, 'деньги: смену не сдать посреди чужой оплаты, а оплату — не провести в сданную смену', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'expenses']);
    const tea = (await t.owner.products.save({ name: 'Чай', price: 1_000, category: 'x', costPrice: 0, stockQty: 0, trackStock: false })).id;
    const g = await guest(t);
    await t.admin.debts.create({ customerId: g, amount: 1_000_000, reason: 'долг', overrideReason: 'проверка' });
    for (let k = 0; k < 8; k++) {
      const { id } = await t.a.shifts.open({ cashStart: 0 });
      const work = Array.from({ length: 8 }, (_, i) =>
        i % 4 === 0 ? t.b.expenses.create({ amount: 10, category: 'other', paymentMethod: 'cash', comment: '' })
        : i % 4 === 1 ? t.b.shifts.cashMovement({ kind: 'deposit', amount: 7 })
        : i % 4 === 2 ? t.b.debts.pay({ id: g, amount: 500, method: 'cash' })
        : t.b.sales.create({ items: [{ productId: tea, qty: 1 }], paymentMethod: 'cash' }));
      const [closed, ...rest] = await Promise.allSettled([t.a.shifts.close({ cashActual: 0 }), ...work]);
      assert.equal(closed.status, 'fulfilled');
      // Не успевшие — «смена не открыта» (расход без смены разрешён), а не тихо в сданную
      for (const r of rest) if (r.status === 'rejected') assert.equal((r.reason as RpcFailure).body.code, 'NO_SHIFT', (r.reason as Error).message);
      const saved = (await t.owner.shifts.list({})).find((s) => s.id === id)!;
      assert.equal(saved.cashExpected, (await t.owner.shifts.get({ id })).expectedCash, 'касса при сдаче и та же смена потом');
    }
  });

  test(862, 'деньги: по чеку со списанным долгом товар принимают, а наличные не отдают', async () => {
    const { t } = await club();
    const p = await cola(t);
    const g = await guest(t);
    const s = await t.a.sales.create({ items: [{ productId: p, qty: 3 }], settlement: { payments: [{ method: 'cash', amount: 5_000 }], debt: { customerId: g } } });
    await t.a.debts.pay({ id: g, amount: 5_000, method: 'cash' });
    await t.admin.debts.writeOff({ id: g, reason: 'не вернёт' });
    const info = await t.a.sales.returnInfo({ id: s.id });
    assert.deepEqual([info.blocker, info.refundable], [null, 10_000]);
    const back = (qty: number) => t.a.sales.createReturn({ id: s.id, items: [{ saleItemId: info.items[0].id, qty, restock: true }], method: 'cash', reason: 'вернул' });
    const first = await back(2);
    assert.deepEqual([first.total, first.money], [20_000, 10_000]);
    const last = await back(1);
    assert.deepEqual([last.total, last.money], [10_000, 0]);
    assert.deepEqual(await till(t), { cash: 0, card: 0, revenue: 0 });
  });

  test(863, 'деньги: один долг не погасить дважды с двух касс', async () => {
    const { t } = await club();
    for (let k = 0; k < 6; k++) {
      const g = await guest(t);
      await t.admin.debts.create({ customerId: g, amount: 100_000, reason: 'долг' });
      const r = await Promise.allSettled([t.a, t.b, t.a, t.b, t.admin].map((c) => c.debts.pay({ id: g, amount: 70_000, method: 'cash' })));
      assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
      assert.equal(await owes(g), 30_000);
    }
    assert.equal((await till(t)).cash, 6 * 70_000);
  });

  test(864, 'деньги: чек, по которому деньги уже не «отменить», не удаляется', async () => {
    const { t } = await club();
    const p = await cola(t);
    const g = await guest(t);
    const s = await t.a.sales.create({ items: [{ productId: p, qty: 2 }], settlement: inDebt(g) });
    await t.a.debts.pay({ id: g, amount: 15_000, method: 'cash' });
    await assert.rejects(t.admin.sales.remove({ id: s.id, reason: 'ошибка' }), rpcFails(400, 'DEBT_PAID'));
    // Отменили оплату долга — чек удаляется, и всё по нулям
    const pay = (await t.owner.debts.ledger({ id: g })).events.find((e) => e.type === 'payment')!;
    await t.admin.debts.voidPayment({ id: pay.paymentId!, reason: 'ошибка' });
    await t.admin.sales.remove({ id: s.id, reason: 'ошибка' });
    assert.deepEqual([await till(t), await owes(g)], [{ cash: 0, card: 0, revenue: 0 }, 0]);
  });

  /** Гость платит по QR: «банк» из тестового провайдера */
  const online = async (t: Till, amount: number) => {
    const o = await t.a.payments.online.create({ amount, purpose: 'sale', description: 'QR' });
    await fetch(`${base}/public/pay/test/${o.payUrl.split('/pay/test/')[1]}/pay`, { method: 'POST' });
    return { method: 'online' as const, amount, onlinePaymentId: o.id };
  };

  test(865, 'деньги: чек удалён или сессия отменена — онлайн-оплата ждёт возврата гостю, а не исчезает', async () => {
    const { t, play } = await club();
    await t.owner.payments.integrations.save({ kind: 'online', provider: 'test', settings: {}, isActive: true });
    const p = await cola(t);
    const s = await t.a.sales.create({ items: [{ productId: p, qty: 1 }], settlement: { payments: [await online(t, 10_000)] } });
    await t.a.sales.remove({ id: s.id, reason: 'ошибка' });
    const id = await play({ payments: [await online(t, 40_000), { method: 'card', amount: 20_000 }] });
    await t.a.club.sessions.cancel({ id, reason: 'передумал' });
    assert.deepEqual(await till(t), { cash: 0, card: 0, revenue: 0 });
    const waiting = await t.a.payments.online.list({ state: 'unused' });
    assert.deepEqual(waiting.map((o) => [o.amount, o.voided]), [[40_000, true], [10_000, true]]);
  });

  test(866, 'деньги: долг за сессию вернули, пока играют, — отмена, скидка и исправление долга это помнят', async () => {
    const { t, play } = await club();
    const cancelled = await guest(t);
    const a = await play(inDebt(cancelled));
    await t.a.debts.pay({ id: cancelled, amount: 60_000, method: 'cash' });
    await t.a.club.sessions.cancel({ id: a, reason: 'не та точка' });
    assert.deepEqual([await till(t), await owes(cancelled)], [{ cash: 0, card: 0, revenue: 0 }, 0], 'отмена вернула гостю его деньги');

    const half = await guest(t);
    const b = await play({ payments: [{ method: 'cash', amount: 20_000 }], debt: { customerId: half } });
    await t.a.debts.pay({ id: half, amount: 10_000, method: 'cash' });
    // Отдал 30 000 из 60 000, счёт стал 15 000: долг 30 000 сгорает, 15 000 — на руки
    const r = await t.admin.club.sessions.close({ id: b, discount: { percent: 75, reason: 'сломался стол' } });
    assert.deepEqual([r.totalAmount, r.refund, await owes(half)], [15_000, 15_000, 0]);
    assert.deepEqual(await till(t), { cash: 15_000, card: 0, revenue: 15_000 });

    const fixed = await guest(t);
    const c = await play(inDebt(fixed));
    const debt = (await pool.query(`SELECT id FROM debts WHERE ref_type = 'session' AND ref_id = $1`, [c])).rows[0].id as number;
    await t.admin.debts.correct({ id: debt, amount: 20_000, reason: 'записали лишнее' });
    assert.equal((await t.a.club.sessions.preview({ id: c })).remainingToPay, 20_000);
    await t.a.club.sessions.close({ id: c, payRest: 'cash' });
    assert.deepEqual([await till(t), await owes(fixed)], [{ cash: 35_000, card: 0, revenue: 75_000 }, 40_000]);

    // Списанный долг клиент не платил — «возврата» с него нет
    const lost = await guest(t);
    const d = await play(inDebt(lost));
    await t.admin.debts.writeOff({ id: lost, reason: 'не вернёт' });
    assert.equal((await t.admin.club.sessions.close({ id: d, discount: { percent: 100, reason: 'сломался стол' } })).refund, 0);
    assert.equal((await till(t)).cash, 35_000);
  });

  test(867, 'деньги: абонемент платит только за неоплаченное', async () => {
    const { t, play } = await club();
    const g = await guest(t);
    const plan = await t.owner.club.memberships.savePlan({ name: '10 часов', minutes: 600, price: 300_000 });
    const m = await t.a.club.memberships.sell({ planId: plan.id, customer: { customerId: g }, payRest: 'cash' });
    const left = async () => (await t.a.club.memberships.ofCustomer({ customerId: g }))[0].minutesLeft;
    const older = (id: number) => pool.query(`UPDATE sessions SET started_at = started_at - interval '39 minutes 30 seconds' WHERE id = $1`, [id]);
    const paid = await play({ payments: [{ method: 'cash', amount: 60_000 }] });
    await older(paid);
    assert.equal(await fail(t.a.club.sessions.close({ id: paid, membershipId: m.id })), '400 ALREADY_PAID');
    assert.equal(await left(), 600);
    await t.a.club.sessions.close({ id: paid });
    // Внесли 45 000 из 60 000 — с абонемента уходит четверть сыгранного, а не всё
    const part = await play();
    await older(part);
    await pool.query(`UPDATE sessions SET customer_id = $2 WHERE id = $1`, [part, g]);
    await pool.query(
      `INSERT INTO payments (business_id, created_by, shift_id, method, amount, source, kind, ref_type, ref_id) SELECT business_id, opened_by, shift_id, 'cash', 45000, 'session', 'prepaid', 'session', id FROM sessions WHERE id = $1`,
      [part],
    );
    const r = await t.a.club.sessions.close({ id: part, membershipId: m.id });
    assert.deepEqual([r.membershipAmount, r.membershipMinutes, await left()], [15_000, 10, 590]);
  });

  test(868, 'деньги: шапка видит исправленный долг и две отмены в одну секунду', async () => {
    const { t } = await club();
    const p = await cola(t);
    const g = await guest(t);
    const header = async () => (await t.owner.reports.summary()) as unknown as { debts: { total: number }; shift: { expectedCash: number } };
    const { id } = await t.admin.debts.create({ customerId: g, amount: 50_000, reason: 'долг' });
    assert.equal((await header()).debts.total, 50_000);
    await t.admin.debts.correct({ id, amount: 20_000, reason: 'ошибся' });
    assert.equal((await header()).debts.total, 30_000);
    const sell = () => t.a.sales.create({ items: [{ productId: p, qty: 1 }], paymentMethod: 'cash' });
    const [x, y] = [await sell(), await sell()];
    await new Promise((r) => setTimeout(r, 1020 - (Date.now() % 1000)));
    await t.a.sales.remove({ id: x.id, reason: '' });
    assert.equal((await header()).shift.expectedCash, 10_000);
    await t.a.sales.remove({ id: y.id, reason: '' });
    assert.equal((await header()).shift.expectedCash, 0);
  });

  test(869, 'деньги: удалённый чек магазина возвращает заказ в ожидание, кафе — отменяет, счёт гостиницы не удаляется', async () => {
    const shop = await newBusiness(['bar', 'shifts', 'debts', 'shop'], 'shop');
    await shop.a.shifts.open({ cashStart: 0 });
    const o = await shop.a.shop.create({ items: [{ productId: await cola(shop), qty: 3 }] });
    const sale = (id: number, table: string) => pool.query(`SELECT sale_id, status FROM ${table} WHERE id = $1`, [id]).then((r) => r.rows[0] as { sale_id: number; status: string });
    await shop.a.shop.pay({ id: o.id, method: 'cash' });
    await shop.a.sales.remove({ id: (await sale(o.id, 'shop_orders')).sale_id, reason: 'ошибка' });
    assert.equal((await sale(o.id, 'shop_orders')).status, 'open');
    await shop.a.shop.pay({ id: o.id, method: 'card' });
    assert.deepEqual(await till(shop), { cash: 0, card: 30_000, revenue: 30_000 });

    const cafe = await newBusiness(['bar', 'shifts', 'debts', 'cafe'], 'cafe');
    await cafe.a.shifts.open({ cashStart: 0 });
    const c = await cafe.a.cafe.orders.open({ tableId: (await cafe.owner.cafe.tables.save({ name: 'Т1' })).id, guests: 2 });
    await cafe.a.cafe.orders.addItem({ id: c.id, productId: await cola(cafe), qty: 2 });
    await cafe.a.cafe.orders.send({ id: c.id });
    const paid = await cafe.a.cafe.orders.pay({ id: c.id, payRest: 'cash', tip: { amount: 5_000, method: 'cash' } });
    await cafe.a.sales.remove({ id: paid.saleId, reason: 'ошибка' });
    assert.deepEqual([(await sale(c.id, 'cafe_orders')).status, await till(cafe)], ['cancelled', { cash: 0, card: 0, revenue: 0 }]);

    const hotel = await newBusiness(['bar', 'shifts', 'debts', 'hotel'], 'hotel');
    await hotel.a.shifts.open({ cashStart: 0 });
    const day = (n: number) => new Date(Date.now() + 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    const h = await hotel.a.hotel.stays.create({ roomId: (await hotel.owner.hotel.rooms.create({ name: '1', nightlyRate: 200_000 })).id, guestName: 'Гость', arrivesOn: day(0), departsOn: day(1), checkIn: true });
    await hotel.a.hotel.stays.prepay({ id: h.id, method: 'cash', amount: 150_000 });
    await hotel.a.hotel.stays.checkout({ id: h.id, method: 'cash' });
    await assert.rejects(hotel.admin.sales.remove({ id: (await sale(h.id, 'hotel_stays')).sale_id, reason: 'ошибка' }), rpcFails(400, 'KEPT_SALE'));
    assert.deepEqual(await till(hotel), { cash: 200_000, card: 0, revenue: 200_000 });
  });

  test(871, 'деньги: зарплату не выплатить дважды, а её расход не удалить в обход «Зарплаты»', async () => {
    const { t } = await club();
    const who = (await t.owner.payroll.list({})).rows[0].userId;
    const month = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 7);
    await t.owner.payroll.addEntry({ userId: who, month, kind: 'bonus', amount: 100_000, note: 'за работу' });
    await t.a.shifts.cashMovement({ kind: 'deposit', amount: 500_000 });
    const r = await Promise.allSettled([1, 2, 3].map(() => t.owner.payroll.addEntry({ userId: who, month, kind: 'payout', amount: 100_000, method: 'cash', note: '' })));
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    const spent = (await t.admin.expenses.list({})).rows[0];
    assert.equal(await fail(t.admin.expenses.remove({ id: spent.id })), '409 LINKED');
    assert.equal((await till(t)).cash, 400_000);
  });

  test(883, 'деньги: блюдо вернули — вернулось и его обслуживание, а чаевые остались; баллы — в доле от всего чека', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'cafe'], 'cafe');
    await t.owner.cafe.settings.save({ servicePct: 10 });
    await t.owner.loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
    // Виртуальная касса подключена: чек возврата должен повторять чек продажи
    await pool.query(`INSERT INTO integrations (business_id, kind, provider, is_active, hook_token, settings) VALUES ($1, 'fiscal', 'test', TRUE, $2, '{"serviceIkpu":"111","goodsIkpu":"222"}')`, [t.id, String(t.id).padStart(32, 'a')]);
    await t.a.shifts.open({ cashStart: 0 });
    const who = await guest(t);
    const soup = await cola(t);
    const o = await t.a.cafe.orders.open({ tableId: (await t.owner.cafe.tables.save({ name: 'Т1' })).id });
    await t.a.cafe.orders.addItem({ id: o.id, productId: soup, qty: 3 });
    await t.a.cafe.orders.send({ id: o.id });
    const paid = await t.a.cafe.orders.pay({ id: o.id, payRest: 'cash', tip: { amount: 2_000, method: 'cash' }, loyalty: { customerId: who, redeem: 0 } });
    assert.deepEqual([paid.due, paid.service, paid.pointsEarned], [33_000, 3_000, 1_650]);

    const info = await t.a.sales.returnInfo({ id: paid.saleId });
    assert.deepEqual([info.extra, info.refundable], [{ title: 'Обслуживание', amount: 3_000, refunded: 0 }, 33_000]);
    const back = (qty: number) => t.a.sales.createReturn({ id: paid.saleId, items: [{ saleItemId: info.items[0].id, qty, restock: true }], method: 'cash', reason: 'пересолено' });
    const one = await back(1);
    assert.deepEqual([one.total, one.money, one.service], [11_000, 11_000, 1_000]);
    assert.deepEqual(await till(t), { cash: 24_000, card: 0, revenue: 22_000 });
    const points = async () => Number((await pool.query('SELECT SUM(delta) AS n FROM loyalty_entries WHERE customer_id = $1', [who])).rows[0].n);
    assert.equal(await points(), 1_100);

    // Остальное — ровно остаток чека; чаевые официанта не тронуты
    assert.equal((await back(2)).total, 22_000);
    assert.deepEqual(await till(t), { cash: 2_000, card: 0, revenue: 0 });
    assert.equal(await points(), 0);
    const f = (await pool.query(`SELECT kind, total, lines FROM fiscal_receipts WHERE business_id = $1 ORDER BY id`, [t.id])).rows;
    assert.deepEqual(f.map((x) => [x.kind, Number(x.total), x.lines.map((l: { name: string; ikpu: string; amount: number }) => `${l.name} ${l.ikpu} ${l.amount}`)]), [
      ['sale', 33_000, ['Кола 222 30000', 'Обслуживание 111 3000']],
      ['refund', 11_000, ['Кола 222 10000', 'Обслуживание 111 1000']],
      ['refund', 22_000, ['Кола 222 20000', 'Обслуживание 111 2000']],
    ]);
  });

  test(884, 'деньги: учебный центр — новая цена, расписание и учитель не меняют прошлые месяцы', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'school'], 'school');
    await t.a.shifts.open({ cashStart: 0 });
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    const first = (back: number) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back, 1)).toISOString().slice(0, 10);
    const [old, last, now] = [first(2), first(1), first(0)];
    const [anna, boris] = (await t.owner.users.list()).users.filter((u) => u.role === 'operator').map((u) => u.id);
    const course = (await t.owner.school.courses.save({ name: 'Курс', monthlyPrice: 300_000 })).id;
    const group = { courseId: course, name: 'А1', teacherId: anna, days: [0, 1, 2, 3, 4, 5, 6], startsAt: '10:00', durationMin: 60, payKind: 'percent' as const, payValue: 40, startedOn: old };
    const { id } = await t.owner.school.groups.save(group);
    const pupil = await t.admin.school.enrollments.create({ groupId: id, student: { name: 'Ученик' }, joinedOn: old });
    const charges = async () => (await t.owner.school.students.card({ id: pupil.customerId })).enrollments[0].charges.map((c) => [`${c.month}-01`, c.amount]);
    assert.deepEqual(await charges(), [[now, 300_000], [last, 300_000], [old, 300_000]]);

    // Прошлый месяц оплачен и посчитан учителю: 40% — Анне
    await t.a.school.enrollments.pay({ id: pupil.enrollmentId, payments: [{ method: 'cash', amount: 300_000 }] });
    // Платёж переписать нельзя (так и задумано) — переносим в прошлый месяц в обход запрета
    await pool.query(`ALTER TABLE payments DISABLE TRIGGER USER`);
    await pool.query(`UPDATE payments SET created_at = $2::date + interval '10 days' WHERE business_id = $1`, [t.id, last]);
    await pool.query(`ALTER TABLE payments ENABLE TRIGGER USER`);
    const commission = async (month: string) => Object.fromEntries((await t.owner.payroll.list({ month: month.slice(0, 7) })).rows.map((r) => [r.userId, r.commission]));
    assert.equal((await commission(last))[anna], 120_000);

    // С этого месяца — другой учитель, другая ставка, цена и дни
    await t.owner.school.groups.save({ ...group, id, teacherId: boris, payValue: 50, days: [0] });
    await t.admin.school.enrollments.save({ id: pupil.enrollmentId, monthlyPrice: 900_000 });
    await t.a.school.enrollments.pay({ id: pupil.enrollmentId, payments: [{ method: 'cash', amount: 100_000 }] });
    const [before, after] = [await commission(last), await commission(now)];
    assert.deepEqual([before[anna], before[boris], after[anna], after[boris]], [120_000, 0, 0, 50_000]);
    assert.deepEqual(await charges(), [[now, 900_000], [last, 300_000], [old, 300_000]]);

    // Ушёл последним днём прошлого месяца: этот убран, прошлые — как были, а не по 900 000
    await t.admin.school.enrollments.leave({ id: pupil.enrollmentId, leftOn: new Date(Date.parse(now) - 86_400_000).toISOString().slice(0, 10) });
    assert.deepEqual(await charges(), [[last, 300_000], [old, 300_000]]);
  });

  test(885, 'деньги: оплату визита отменили — всё вернулось, визит ждёт оплаты; оплатили заново — всё списалось один раз', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'salon'], 'salon');
    await t.owner.loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
    const master = (await t.owner.users.list()).users.find((u) => u.role === 'operator')!.id;
    await pool.query('UPDATE users SET is_master = TRUE, commission_pct = 40 WHERE id = $1', [master]);
    const [paint, shampoo] = [await cola(t), (await t.owner.products.save({ name: 'Шампунь', price: 30_000, category: '', costPrice: 10_000, stockQty: 10, trackStock: true })).id];
    const service = (await t.owner.salon.services.save({ name: 'Окраска', price: 100_000, durationMin: 60 })).id;
    await t.owner.salon.services.saveMaterials({ id: service, items: [{ ingredientId: paint, qty: 2 }] });
    await t.a.shifts.open({ cashStart: 0 });
    const g = await guest(t);
    const v = await t.admin.salon.visits.create({ kind: 'queue', masterId: master, customer: { customerId: g }, serviceIds: [service] });
    await t.admin.salon.visits.start({ id: v.id, masterId: master });
    await t.a.sales.create({ items: [{ productId: shampoo, qty: 1 }], ref: { type: 'visit', id: v.id } });
    const state = async () => ({
      ...(await till(t)),
      points: (await t.owner.loyalty.customer({ id: g })).balance,
      debt: (await t.owner.debts.ledger({ id: g })).remaining,
      paint: (await t.owner.products.list()).find((p) => p.id === paint)!.stockQty,
      commission: (await t.owner.payroll.list({})).rows.find((r) => r.userId === master)!.commission,
    });
    const before = await state();
    const pay = (cash: number) => t.a.salon.visits.close({ id: v.id, settlement: { payments: [{ method: 'cash', amount: cash }], ...(cash < 130_000 ? { debt: { customerId: g } } : {}) } });
    await pay(100_000);
    await t.a.debts.pay({ id: g, amount: 10_000, method: 'card' });
    assert.deepEqual(await state(), { cash: 100_000, card: 10_000, revenue: 130_000, points: 5_000, debt: 20_000, paint: 498, commission: 40_000 });

    // Причина обязательна; дважды не отменить
    await assert.rejects(t.a.salon.visits.unpay({ id: v.id, reason: '' }), rpcFails(400));
    assert.equal((await t.admin.salon.visits.unpay({ id: v.id, reason: 'не та сумма' })).status, 'finished');
    assert.deepEqual(await state(), before);
    assert.equal(await fail(t.admin.salon.visits.unpay({ id: v.id, reason: 'ещё раз' })), '409 NOT_PAID');

    await pay(130_000);
    assert.deepEqual(await state(), { cash: 130_000, card: 0, revenue: 130_000, points: 6_500, debt: 0, paint: 498, commission: 40_000 });
    await t.admin.salon.visits.unpay({ id: v.id, reason: 'проверка' });
    await pay(130_000);
    assert.deepEqual(await state(), { cash: 130_000, card: 0, revenue: 130_000, points: 6_500, debt: 0, paint: 498, commission: 40_000 });

    // Смену сдали — её деньги не меняются
    await t.a.shifts.close({ cashActual: 130_000, barCount: (await t.owner.products.list()).map((p) => ({ productId: p.id, actual: p.stockQty })) });
    assert.match(await t.admin.salon.visits.unpay({ id: v.id, reason: 'поздно' }).then(() => '', (e: RpcFailure) => e.message), /уже сдана/);
  });

  test(886, 'смена: сданная с недостачей видна владельцу, прошлая касса — следующему кассиру, сотни товаров смену не держат', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts'], 'shop');
    const tea = await cola(t);
    const { id: first } = await t.a.shifts.open({ cashStart: 0 });
    assert.equal((await t.a.shifts.handover()).cashLeft, null);
    await t.a.sales.create({ items: [{ productId: tea, qty: 5 }], paymentMethod: 'cash' });
    // До 50 товаров пересчёт обязателен
    assert.equal(await fail(t.a.shifts.close({ cashActual: 49_400 })), '400 VALIDATION');
    await t.a.shifts.close({ cashActual: 49_400, barCount: [{ productId: tea, actual: 494 }] });
    const waiting = await t.owner.shifts.waiting();
    assert.deepEqual(waiting.map((w) => [w.id, w.discrepancy, w.barShortage]), [[first, -600, 10_000]]);
    // Свою смену сотрудник не принимает — ему она и не напоминает о себе
    assert.deepEqual(await t.a.shifts.waiting(), []);

    // Следующий видит, сколько оставили; открыл с другой суммой — это видно в списке смен и в журнале
    assert.equal((await t.b.shifts.handover()).cashLeft, 49_400);
    const { id: second } = await t.b.shifts.open({ cashStart: 40_000 });
    assert.deepEqual((await t.owner.shifts.list({})).map((s) => [s.id, s.cashStart, s.cashLeft]), [[second, 40_000, 49_400], [first, 0, null]]);
    assert.equal((await pool.query(`SELECT new_value->>'cashLeft' AS n FROM audit_log WHERE action = 'shift.open' AND entity_id = $1`, [second])).rows[0].n, '49400');
    await t.owner.shifts.confirm({ id: first });
    assert.deepEqual(await t.owner.shifts.waiting(), []);

    // Магазин: 600 товаров — смена сдаётся без пересчёта, остатки не тронуты, ревизии нет
    await pool.query(`INSERT INTO products (business_id, name, price, category, cost_price, stock_qty, track_stock) SELECT $1, 'Товар ' || n, 1000, '', 500, 7, TRUE FROM generate_series(1, 600) n`, [t.id]);
    const closed = await t.b.shifts.close({ cashActual: 40_000 });
    assert.deepEqual([closed.barRevision ?? null, closed.barShortage ?? null], [null, null]);
    assert.equal((await t.owner.products.list()).filter((p) => p.stockQty === 7).length, 600);
  });

  test(887, 'возврат: блюдо на полку не вернуть и себестоимость из отчёта не снять, колу из того же заказа — можно', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'cafe'], 'cafe');
    await t.a.shifts.open({ cashStart: 0 });
    const drink = await cola(t);
    const soup = (await t.owner.products.save({ name: 'Лагман', price: 40_000, category: '', costPrice: 15_000, stockQty: 0, trackStock: false })).id;
    const o = await t.a.cafe.orders.open({});
    for (const productId of [drink, soup]) await t.a.cafe.orders.addItem({ id: o.id, productId, qty: 1 });
    await t.a.cafe.orders.send({ id: o.id });
    const { saleId } = await t.a.cafe.orders.pay({ id: o.id, payRest: 'cash' });
    const info = await t.a.sales.returnInfo({ id: saleId });
    assert.deepEqual(info.items.map((i) => [i.name, i.shelf]), [['Кола', true], ['Лагман', false]]);
    await t.a.sales.createReturn({ id: saleId, items: info.items.map((i) => ({ saleItemId: i.id, qty: 1, restock: true })), method: 'cash', reason: 'не понравилось' });
    assert.deepEqual((await pool.query(`SELECT cost FROM sale_returns WHERE sale_id = $1`, [saleId])).rows.map((r) => Number(r.cost)), [6_000]);
    assert.deepEqual((await t.owner.products.list()).map((p) => [p.name, p.stockQty]).sort(), [['Кола', 500], ['Лагман', 0]]);
  });

  test(888, 'деньги: оплату стола отменили — сессия на паузе с той же минуты, предоплата на месте; стол заняли — на соседнем', async () => {
    const { t } = await club();
    await t.owner.loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
    const [p, g] = [await cola(t), await guest(t)];
    const [one, two] = [(await t.owner.club.stations.save({ name: 'А', zone: 'Зал', hourlyRate: 60_000 })).id, (await t.owner.club.stations.save({ name: 'Б', zone: 'Зал', hourlyRate: 60_000 })).id];
    const { id } = await t.a.club.sessions.start({ stationId: one, mode: 'time', minutes: 60, customerId: g, prepay: { payments: [{ method: 'cash', amount: 20_000 }], debt: { customerId: g } } });
    await t.a.sales.create({ items: [{ productId: p, qty: 3 }], ref: { type: 'session', id } });
    const state = async () => ({ ...(await till(t)), points: (await t.owner.loyalty.customer({ id: g })).balance, debt: (await t.owner.debts.ledger({ id: g })).remaining, journal: await owes(g) });
    const before = await state();
    assert.deepEqual(before, { cash: 20_000, card: 0, revenue: 0, points: 0, debt: 40_000, journal: 40_000 });

    // Скидка 50% съела часть долга, взятого при старте, — отмена возвращает и его
    const paid = await t.admin.club.sessions.close({ id, payRest: 'card', discount: { percent: 50, reason: 'день рождения' } });
    assert.deepEqual([paid.totalAmount, paid.paidNow, paid.refund], [45_000, 0, 0]);
    assert.equal((await state()).debt, 25_000);
    await assert.rejects(t.owner.club.sessions.unpay({ id, reason: 'проверка' }), rpcFails(403));
    assert.equal(await fail(t.admin.club.sessions.unpay({ id, reason: '' })), '400 VALIDATION');
    const back = await t.admin.club.sessions.unpay({ id, reason: 'не тому скидка' });
    assert.deepEqual([back.station, back.moved, back.refunded], ['А', false, { cash: 0, card: 0, online: 0 }]);
    assert.deepEqual(await state(), before);
    assert.equal(await fail(t.admin.club.sessions.unpay({ id, reason: 'ещё раз' })), '409 NOT_PAID');
    const s = await t.a.club.sessions.get({ id });
    assert.ok(s.pausedAt, 'на паузе');

    // Без скидки: 90 000 = 20 000 предоплаты + 40 000 в долг + 30 000 сейчас; половину долга за остаток вернули — вернётся и она
    await t.a.club.sessions.close({ id, settlement: { payments: [{ method: 'cash', amount: 10_000 }], debt: { customerId: g } } });
    await t.a.debts.pay({ id: g, amount: 50_000, method: 'card' });
    assert.deepEqual([(await state()).cash, (await state()).card, (await state()).debt], [30_000, 50_000, 10_000]);
    // За столом уже играют другие — сессия встаёт на соседний той же зоны
    await t.a.club.sessions.start({ stationId: one, mode: 'unlimited' });
    const moved = await t.admin.club.sessions.unpay({ id, reason: 'карта, а не наличные' });
    assert.deepEqual([moved.station, moved.moved, moved.refunded], ['Б', true, { cash: 10_000, card: 10_000, online: 0 }]);
    // Долг, взятый при старте, остаётся возвращённым: 40 000 из 50 000 были за него
    assert.deepEqual(await state(), { cash: 20_000, card: 40_000, revenue: 0, points: 0, debt: 0, journal: 0 });
    await t.a.club.sessions.close({ id, payRest: 'card' });
    assert.deepEqual([(await state()).cash, (await state()).card, (await state()).revenue], [20_000, 70_000, 90_000]);

    // Оба стола заняты — сказано, что делать; ничего не изменилось
    await t.a.club.sessions.start({ stationId: two, mode: 'unlimited' });
    const full = await state();
    assert.equal(await fail(t.admin.club.sessions.unpay({ id, reason: 'мест нет' })), '409 STATION_BUSY');
    assert.deepEqual(await state(), full);
  });

  test(889, 'деньги: часы абонемента при отмене оплаты стола возвращаются, а шапка пересчитывается и без платежей', async () => {
    const { t, play } = await club();
    const g = await guest(t);
    const plan = await t.owner.club.memberships.savePlan({ name: '5 часов', minutes: 300, price: 200_000 });
    const m = await t.a.club.memberships.sell({ planId: plan.id, customer: { customerId: g }, payRest: 'cash' });
    const left = async () => Number((await pool.query('SELECT minutes_left FROM customer_memberships WHERE id = $1', [m.id])).rows[0].minutes_left);
    const id = await play();
    await pool.query(`UPDATE sessions SET started_at = now() - interval '3570 seconds' WHERE id = $1`, [id]);
    const x = await t.a.club.sessions.close({ id, membershipId: m.id, payRest: 'cash' });
    assert.deepEqual([x.membershipAmount, x.paidNow], [60_000, 0]);
    const head = async () => ((await t.owner.reports.summary()) as unknown as { shift: { revenue: number } }).shift.revenue;
    assert.equal(await head(), 60_000);
    await t.admin.club.sessions.unpay({ id, reason: 'не тот гость' });
    assert.deepEqual([await left(), await head()], [300, 0]);
  });

  test(894, 'деньги: оплату выезда отменили — счёт ждёт оплаты, номер не тронут; смену без него не сдать; выселили по ошибке — вернули', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'hotel'], 'hotel');
    await t.owner.loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
    const [p, g] = [await cola(t), await guest(t)];
    await t.a.shifts.open({ cashStart: 0 });
    const day = (n: number) => new Date(Date.now() + 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    const roomId = (await t.owner.hotel.rooms.create({ name: '7', nightlyRate: 200_000 })).id;
    const { id } = await t.a.hotel.stays.create({ roomId, guestName: 'Рустам', arrivesOn: day(-1), departsOn: day(2), checkIn: true });
    await t.a.hotel.stays.addCharge({ id, productId: p, qty: 2 });
    await t.a.hotel.stays.prepay({ id, method: 'cash', amount: 50_000 });
    const state = async () => ({ ...(await till(t)), points: (await t.owner.loyalty.customer({ id: g })).balance, cola: (await t.owner.products.list())[0].stockQty });
    const before = await state();
    const out = () => t.a.hotel.stays.checkout({ id, method: 'cash', loyalty: { customerId: g, redeem: 0 } });
    assert.equal((await out()).due, 170_000);
    assert.deepEqual(await state(), { cash: 220_000, card: 0, revenue: 220_000, points: 11_000, cola: 498 });
    assert.deepEqual((await t.a.hotel.board()).left.map((l) => [l.id, l.roomName, l.total, l.method]), [[id, '7', 220_000, 'cash']]);

    assert.equal(await fail(t.admin.hotel.stays.unpay({ id, reason: '' })), '400 VALIDATION');
    assert.deepEqual((await t.admin.hotel.stays.unpay({ id, reason: 'карта' })).refunded, { cash: 170_000, card: 0, online: 0 });
    assert.deepEqual(await state(), before);
    // В номер уже заселили других — счёт прежнего гостя это не держит
    await t.a.hotel.rooms.clean({ id: roomId });
    const next = await t.a.hotel.stays.create({ roomId, guestName: 'Новый', arrivesOn: day(0), departsOn: day(1), checkIn: true });
    const b = await t.a.hotel.board();
    assert.deepEqual([b.unpaid.map((u) => [u.id, u.roomFree, u.checkout.due]), b.left, b.rooms[0].stays.map((x) => x.id)], [[[id, false, 170_000]], [], [next.id]]);
    assert.equal(await fail(t.admin.hotel.stays.returnToRoom({ id })), '409 ROOM_BUSY');
    const count = (await t.owner.products.list()).map((x) => ({ productId: x.id, actual: x.stockQty }));
    assert.equal(await fail(t.a.shifts.close({ cashActual: 50_000, barCount: count })), '409 UNPAID_STAYS');
    // Забыли колу — дописали и приняли картой; номер новых гостей не трогается
    await t.a.hotel.stays.addCharge({ id, productId: p, qty: 1 });
    await t.a.hotel.stays.checkout({ id, method: 'card', loyalty: { customerId: g, redeem: 0 } });
    assert.deepEqual(await state(), { cash: 50_000, card: 180_000, revenue: 230_000, points: 11_500, cola: 497 });
    assert.equal((await t.a.hotel.board()).rooms[0].status, 'occupied');

    // Вторых выселили по ошибке: отменили и вернули в номер
    await t.a.hotel.stays.checkout({ id: next.id, method: 'cash' });
    await t.admin.hotel.stays.unpay({ id: next.id, reason: 'не уехали' });
    await t.a.hotel.stays.returnToRoom({ id: next.id });
    const room = (await t.a.hotel.board()).rooms[0];
    assert.deepEqual([room.status, room.stays.map((x) => [x.id, x.status, x.departsOn])], ['occupied', [[next.id, 'in_house', day(1)]]]);

    // По счёту вернули товар — целиком уже не отменить
    const saleId = (await pool.query('SELECT sale_id FROM hotel_stays WHERE id = $1', [id])).rows[0].sale_id;
    const info = await t.a.sales.returnInfo({ id: saleId });
    await t.a.sales.createReturn({ id: saleId, items: [{ saleItemId: info.items[0].id, qty: 1, restock: true }], method: 'cash', reason: 'не пил' });
    assert.equal(await fail(t.admin.hotel.stays.unpay({ id, reason: 'поздно' })), '409 HAS_RETURNS');
  });

  // Короткие случайные вечера: каждый прогон — новые. Не сошлось — SEED в тексте ошибки; подольше — npm run evening
  const seed = Date.now() % 1_000_000;
  for (const i of [0, 1]) test(897 + i, `деньги: случайный вечер с оплатой по QR — ${(seed + i) % 2 ? 'Payme' : 'Click'}`, async () => void (await onlineEvening(seed + i, 60)));
  test(872, 'деньги: случайный вечер клуба', async () => void (await evening(seed, 27)));
  for (const [i, trade] of (['cafe', 'shop', 'hotel', 'salon', 'school', 'tournaments'] as const).entries()) test(873 + i, `деньги: случайный день — ${trade}`, async () => void (await tradeDay(trade, seed + i, 45)));
}
