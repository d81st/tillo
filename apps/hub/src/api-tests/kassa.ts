import assert from 'node:assert/strict';
import { pool, owner, admin, operator, productIds, rpc, summary, rpcError, asApi, rpcFails, age, test } from './kit.js';

/** Касса клуба: сессии, бар, смена */
export default function kassaTests() {
  test(10, 'без открытой смены старт запрещён (NO_SHIFT)', async () => {
    const r = await asApi(rpc().club.sessions.start({ stationId: 1 }));
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'NO_SHIFT');
    await rpc().shifts.open({ cashStart: 100000 });
  });

  test(20, 'регресс: одна продажа из 3 позиций — сумма бара равна sales.total, а не утроена', async () => {
    const s = await rpc().club.sessions.start({ stationId: 1 });
    const sale = await rpc().sales.create({
      sessionId: s.id,
      items: [
        { productId: productIds[0], qty: 1 },
        { productId: productIds[1], qty: 1 },
        { productId: productIds[2], qty: 1 },
      ],
    });
    assert.equal(sale.total, 23000);

    const preview = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(preview.barAmount, 23000);
    assert.equal(preview.barItems.length, 3);
    assert.equal(preview.totalAmount, preview.amount + 23000);

    const stations = await rpc().club.stations.list();
    const st = stations.find((x) => x.id === 1)!;
    assert.equal(st.activeSession?.barAmount, 23000);

    await age(s.id, 60);
    const closed = await rpc().club.sessions.close({ id: s.id, settlement: { payments: [{ method: 'cash', amount: 30000 + 23000 }] }, });
    assert.equal(closed.barAmount, 23000);
    assert.equal(closed.amount, 30000);
    assert.equal(closed.totalAmount, 53000);
    assert.equal(closed.paymentMethod, 'cash');
  });

  test(30, 'склад: продажа списывает остаток, ноль не продаётся', async () => {
    const r = await asApi(rpc().sales.create({ items: [{ productId: productIds[1], qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 8000 }] } }));
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'OUT_OF_STOCK');
    const { rows } = await pool.query('SELECT stock_qty FROM products WHERE id = $1', [productIds[0]]);
    assert.equal(rows[0].stock_qty, 9);
  });

  test(80, 'скидка: без права — 403; с правом — нужна причина и учитывается лимит', async () => {
    const s = await rpc().club.sessions.start({ stationId: 2 });
    await age(s.id, 60);
    const noPerm = await asApi(rpc().club.sessions.close({ id: s.id, settlement: { payments: [{ method: 'cash', amount: 27000 }] },
      discount: { percent: 10, reason: 'Постоянный' }, }));
    assert.equal(noPerm.status, 403);
    const noReason = await asApi(rpc(admin).club.sessions.close({ id: s.id, settlement: { payments: [] }, discount: { percent: 10, reason: '' } }));
    assert.equal(noReason.status, 400);
    assert.equal(noReason.data.field, 'discountReason');
    // смешанная оплата + остаток в долг; «Должники» и «Клиенты» узнают о долге с кассы сразу (живые данные)
    const liveLib = await import('../core/live/index.js');
    const me = await rpc(admin).auth.me();
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe(me.businessId!, undefined, (ev) => liveTopics.push(...ev.topics));
    const closed = await rpc(admin).club.sessions.close({
      id: s.id,
      settlement: { payments: [{ method: 'cash', amount: 10000 }, { method: 'card', amount: 10000 }], debt: { customerName: 'Равшан', phone: '+998 91 234 45 55' } },
      discount: { percent: 10, reason: 'Постоянный клиент' },
    });
    assert.equal(closed.discount, 3000);
    assert.equal(closed.totalAmount, 27000);
    assert.equal(closed.debtAmount, 7000);
    assert.equal(closed.paymentMethod, 'mixed');
    await new Promise((r) => setTimeout(r, 300));
    liveSub.unsubscribe();
    assert.ok(liveTopics.includes('debts') && liveTopics.includes('customers'), `темы: ${liveTopics.join(', ')}`);
  });

  test(90, 'оплата не сходится с суммой — ошибка, ничего не записано', async () => {
    const s = await rpc().club.sessions.start({ stationId: 2 });
    await age(s.id, 30);
    const r = await asApi(rpc().club.sessions.close({ id: s.id, settlement: { payments: [{ method: 'cash', amount: 1000 }] } }));
    assert.equal(r.status, 400);
    assert.equal(r.data.code, 'UNDERPAID');
    const still = await pool.query(`SELECT status FROM sessions WHERE id = $1`, [s.id]);
    assert.equal(still.rows[0].status, 'active');
    await rpc(admin).club.sessions.cancel({ id: s.id });
  });

  test(100, 'режим «по сумме» с предоплатой, пауза и продление', async () => {
    const q = await rpc().club.sessions.quote({ stationId: 2, mode: 'amount', amount: 15000 });
    assert.equal(q.plannedMinutes, 30);
    const s = await rpc().club.sessions.start({
      stationId: 2,
      mode: 'amount',
      amount: 15000,
      prepay: { payments: [{ method: 'card', amount: 15000 }] },
    });
    assert.equal(s.plannedMinutes, 30);
    assert.equal(s.paidAmount, 15000);
    await rpc().club.sessions.pause({ id: s.id });
    await rpc().club.sessions.resume({ id: s.id });
    const ext = await rpc().club.sessions.extend({ id: s.id, minutes: 30 });
    assert.equal(ext.plannedMinutes, 60);
    assert.equal(ext.fixedAmount, 30000);
    // 40 минут игры, из них 10 на паузе → 30 оплачиваемых, но куплено 60 минут за 30 000
    await pool.query(`UPDATE sessions SET started_at = now() - interval '40 minutes' + interval '5 seconds', paused_seconds = 600 WHERE id = $1`, [s.id]);
    const pv = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(pv.minutes, 30);
    assert.equal(pv.amount, 30000);
    assert.equal(pv.remainingToPay, 15000);
    const closed = await rpc().club.sessions.close({ id: s.id, payRest: 'cash', billAt: pv.serverNow });
    assert.equal(closed.prepaid, 15000);
    assert.equal(closed.paidNow, 15000);
    assert.equal(closed.paymentMethod, 'mixed');
  });

  test(110, 'предоплата частью: внесли часть при старте, остаток — при закрытии', async () => {
    const start = (prepay: object) => asApi(rpc().club.sessions.start({ stationId: 2, mode: 'time', minutes: 60, prepay, prepayPartial: true }));
    // Часть — только деньгами, не больше стоимости и не ноль
    assert.equal((await start({ payments: [], debt: { customerName: 'Частичный' } })).data.field, 'prepay');
    assert.equal((await start({ payments: [{ method: 'cash', amount: 40000 }] })).data.field, 'prepay');
    assert.equal((await start({ payments: [] })).data.field, 'prepay');
    const r = await start({ payments: [{ method: 'cash', amount: 10000 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const s = r.data;
    assert.equal(s.fixedAmount, 30000);
    assert.equal(s.paidAmount, 10000);
    assert.equal(s.remainingToPay, 20000);
    // Без части — как раньше: вся сумма или долг
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: 3, mode: 'time', minutes: 60, prepay: { payments: [{ method: 'cash', amount: 10000 }] } }))).data.code, 'UNDERPAID');
    await pool.query(`UPDATE sessions SET started_at = now() - interval '60 minutes' + interval '5 seconds' WHERE id = $1`, [s.id]);
    const pv = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(pv.remainingToPay, 20000);
    const closed = await rpc().club.sessions.close({ id: s.id, payRest: 'card', billAt: pv.serverNow });
    assert.equal(closed.prepaid, 10000);
    assert.equal(closed.paidNow, 20000);
    assert.equal(closed.paymentMethod, 'mixed');
  });

  test(120, 'досрочное завершение по факту и отмена ошибочного продления', async () => {
    const s = await rpc().club.sessions.start({ stationId: 2, mode: 'time', minutes: 60, prepay: { payments: [{ method: 'cash', amount: 30000 }] } });
    assert.equal(s.fixedAmount, 30000);
    // «+30 минут» по ошибке — убираем; купленное при старте убрать нельзя
    const ext = await rpc().club.sessions.extend({ id: s.id, minutes: 30 });
    assert.equal(ext.plannedMinutes, 90);
    assert.equal(ext.extendedMinutes, 30);
    const back = await rpc().club.sessions.unextend({ id: s.id, minutes: 30 });
    assert.equal(back.plannedMinutes, 60);
    assert.equal(back.fixedAmount, 30000);
    assert.equal(back.extendedMinutes, 0);
    assert.equal((await asApi(rpc().club.sessions.unextend({ id: s.id }))).data.code, 'NOTHING_TO_UNDO');
    const log = await pool.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action IN ('session.extend', 'session.unextend') ORDER BY id`, [s.id]);
    assert.deepEqual(log.rows.map((r) => r.action), ['session.extend', 'session.unextend']);

    // Сыграли 30 минут из 60 — досрочно платят по тарифу, лишняя предоплата возвращается
    await age(s.id, 30);
    const pv = await rpc().club.sessions.preview({ id: s.id });
    assert.equal(pv.amount, 30000);
    assert.equal(pv.earlyAmount, 15000);
    const closed = await rpc().club.sessions.close({ id: s.id, early: true, refundMethod: 'cash', billAt: pv.serverNow });
    assert.equal(closed.amount, 15000);
    assert.equal(closed.refund, 15000);
    const row = await pool.query(`SELECT early_finish, amount_final FROM sessions WHERE id = $1`, [s.id]);
    assert.equal(row.rows[0].early_finish, true);
    assert.equal(row.rows[0].amount_final, 15000);
    assert.equal((await pool.query(`SELECT 1 FROM audit_log WHERE entity_id = $1 AND action = 'session.early_finish'`, [s.id])).rowCount, 1);

    // Купленное время вышло — «досрочно» уже не применяется: обычный расчёт
    const s2 = await rpc().club.sessions.start({ stationId: 2, mode: 'time', minutes: 30, prepay: { payments: [{ method: 'cash', amount: 15000 }] } });
    await age(s2.id, 31);
    const pv2 = await rpc().club.sessions.preview({ id: s2.id });
    assert.equal(pv2.earlyAmount, null);
    const c2 = await rpc().club.sessions.close({ id: s2.id, early: true, payRest: 'cash', billAt: pv2.serverNow });
    assert.equal(c2.amount, 15500);
  });

  test(130, 'кассир видит свои смены и отчёт смены, но не чужие', async () => {
    const list = await rpc().shifts.list({ limit: 50 });
    const me = (await rpc().auth.me()).id;
    assert.ok(list.every((r) => r.openedById === me || r.closedById === me));
    const cur = await rpc().shifts.current();
    assert.ok(Array.isArray(cur.shift?.byStation));
    assert.ok(Array.isArray(cur.shift?.byStaff));
  });

  test(140, 'склад и бар: приход на склад, продажа только с бара, выдача не больше склада, выключение склада', async () => {
    const biz = await rpc(owner).settings.business();
    await rpc(owner).settings.saveBusiness({ ...biz, separateWarehouse: true });
    const prod = await rpc(admin).products.save({ name: 'Склад-тест', price: 5000, trackStock: true });
    // Кассир сам принимает приход — он идёт на склад; с бара продать нечего
    const got = await rpc().products.moveStock({ id: prod.id, kind: 'in', qty: 10 });
    assert.deepEqual(got, { stockQty: 0, warehouseQty: 10 });
    const sell = (qty: number) => asApi(rpc().sales.create({ items: [{ productId: prod.id, qty }], settlement: { payments: [{ method: 'cash', amount: 5000 * qty }] } }));
    const none = await sell(1);
    assert.equal(none.data.code, 'OUT_OF_STOCK');
    assert.match(none.data.error, /на баре нет/);
    // Выдать больше, чем на складе, нельзя
    assert.equal((await asApi(rpc().products.moveStock({ id: prod.id, kind: 'to_bar', qty: 11 }))).data.code, 'NOT_ENOUGH');
    assert.deepEqual(await rpc().products.moveStock({ id: prod.id, kind: 'to_bar', qty: 3 }), { stockQty: 3, warehouseQty: 7 });
    assert.equal((await sell(4)).data.code, 'OUT_OF_STOCK');
    await rpc().sales.create({ items: [{ productId: prod.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 10000 }] } });
    assert.deepEqual(await rpc().products.moveStock({ id: prod.id, kind: 'to_warehouse', qty: 1 }), { stockQty: 0, warehouseQty: 8 });
    // Списание — не больше, чем есть, и с причиной; всё видно владельцу в журнале
    assert.equal((await asApi(rpc().products.moveStock({ id: prod.id, kind: 'writeoff', qty: 9, location: 'warehouse', comment: 'Бой' }))).data.code, 'NOT_ENOUGH');
    await rpc().products.moveStock({ id: prod.id, kind: 'writeoff', qty: 1, location: 'warehouse', comment: 'Бой' });
    const log = await pool.query(`SELECT action FROM audit_log WHERE entity = 'product' AND entity_id = $1 ORDER BY id`, [prod.id]);
    assert.deepEqual(log.rows.map((r) => r.action), ['stock.in', 'stock.to_bar', 'stock.to_warehouse', 'stock.writeoff']);
    const moves = await rpc().products.moves({ id: prod.id });
    assert.ok(moves.some((m: any) => m.kind === 'to_bar' && m.location === 'warehouse' && m.qtyDelta === -3));
    // Склад выключили — остатки склада переезжают на бар
    await rpc(owner).settings.saveBusiness({ ...biz, separateWarehouse: false });
    const p = (await rpc().products.list()).find((x: any) => x.id === prod.id)!;
    assert.equal(p.stockQty, 7);
    assert.equal(p.warehouseQty, 0);
    assert.equal((await asApi(rpc().products.moveStock({ id: prod.id, kind: 'to_bar', qty: 1 }))).status, 400);
    // Отрицательный остаток больше не включить: продажа сверх бара запрещена всегда
    assert.equal((await sell(8)).data.code, 'OUT_OF_STOCK');
  });

  test(150, 'старт с опозданием: в пределах настройки, с причиной, без наложения на прошлую сессию, перенос и смену', async () => {
    const shiftRow = (await pool.query(`SELECT id, opened_at FROM shifts WHERE status = 'open' LIMIT 1`)).rows[0];
    await pool.query(`UPDATE shifts SET opened_at = now() - interval '3 hours' WHERE id = $1`, [shiftRow.id]);
    const st = await pool.query<{ id: number }>(
      `INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES
       (1, 'Late 1', 'PS', 60000, 50), (1, 'Late 2', 'PS', 60000, 51), (1, 'Late 3', 'PS', 60000, 52), (1, 'Late 4', 'PS', 60000, 53)
       RETURNING id`,
    );
    const [s1, s2, s3, s4] = st.rows.map((r) => r.id);
    const start = (body: { stationId: number } & Record<string, unknown>, token = operator) => asApi(rpc(token).club.sessions.start({ mode: 'unlimited', ...body }));
    try {
      // Причина обязательна; не больше, чем разрешил клуб (по умолчанию 30 мин); время считает сервер
      assert.equal((await start({ stationId: s1, lateMinutes: 20 })).data.field, 'lateReason');
      assert.equal((await start({ stationId: s1, lateMinutes: 40, lateReason: 'Забыл включить' })).data.code, 'LATE_TOO_LONG');
      assert.equal((await start({ stationId: s1, lateMinutes: 500, lateReason: 'Забыл включить' })).status, 400);
      const r = await start({ stationId: s1, lateMinutes: 20, lateReason: 'Забыл включить' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.lateMinutes, 20);
      assert.equal(r.data.lateReason, 'Забыл включить');
      const ageMin = (Date.now() - new Date(r.data.startedAt).getTime()) / 60000;
      assert.ok(ageMin > 19.5 && ageMin < 21, String(ageMin));
      assert.ok(r.data.minutes >= 20);
      const log = await pool.query(`SELECT new_value, note FROM audit_log WHERE action = 'session.late_start' AND entity_id = $1`, [r.data.id]);
      assert.equal(log.rows[0].new_value.lateMinutes, 20);
      assert.equal(log.rows[0].note, 'Забыл включить');
      // «Отменить в первые 5 минут» — от настоящего нажатия «Старт», а не от времени «задним числом»
      await rpc().club.sessions.cancel({ id: r.data.id, reason: 'Ошиблись столом' });

      // Точка освободилась только что — назад на её прошлое время нельзя (иначе это время оплатят дважды)
      const overlap = await start({ stationId: s1, lateMinutes: 10, lateReason: 'Забыл включить' });
      assert.equal(overlap.data.code, 'LATE_OVERLAP');

      // С лимитом: опоздание меньше купленного; до конца остаётся недоигранное
      assert.equal((await start({ stationId: s2, mode: 'time', minutes: 15, lateMinutes: 20, lateReason: 'Не успел' })).data.field, 'lateMinutes');
      const lim = await start({ stationId: s2, mode: 'time', minutes: 60, lateMinutes: 20, lateReason: 'Не успел' });
      assert.equal(lim.status, 200, JSON.stringify(lim.data));
      assert.ok(lim.data.remainingSeconds > 39 * 60 && lim.data.remainingSeconds <= 40 * 60 + 5, String(lim.data.remainingSeconds));
      await rpc().club.sessions.cancel({ id: lim.data.id });

      // Сессию перенесли с точки — её время на старой точке тоже занято
      const moved = await rpc().club.sessions.start({ stationId: s3, mode: 'unlimited' });
      await rpc().club.sessions.move({ id: moved.id, stationId: s4 });
      assert.equal((await start({ stationId: s3, lateMinutes: 10, lateReason: 'Забыл включить' })).data.code, 'LATE_OVERLAP');
      await rpc().club.sessions.cancel({ id: moved.id });

      // Не раньше открытия смены
      await pool.query(`UPDATE shifts SET opened_at = now() - interval '5 minutes' WHERE id = $1`, [shiftRow.id]);
      const fresh = await pool.query<{ id: number }>(`INSERT INTO stations (business_id, name, zone, hourly_rate, sort_order) VALUES (1, 'Late 5', 'PS', 60000, 54) RETURNING id`);
      assert.equal((await start({ stationId: fresh.rows[0].id, lateMinutes: 15, lateReason: 'Забыл включить' })).data.code, 'LATE_BEFORE_SHIFT');

      // Клуб может выключить; значение настройки проверяется
      const bs = await rpc(owner).settings.business();
      const putBs = (patch: object) => asApi(rpc(owner).settings.saveBusiness({ name: bs.name, phone: '', address: '', openTime: bs.openTime, closeTime: bs.closeTime, ...patch }));
      assert.equal((await putBs({ lateStartMaxMin: 500 })).data.field, 'lateStartMaxMin');
      assert.equal((await putBs({ lateStartMaxMin: 0 })).status, 200);
      assert.equal((await start({ stationId: fresh.rows[0].id, lateMinutes: 2, lateReason: 'Забыл включить' })).data.code, 'LATE_START_OFF');
      await putBs({ lateStartMaxMin: 30 });
      // Владелец время не запускает — и с опозданием тоже
      assert.equal((await start({ stationId: fresh.rows[0].id, lateMinutes: 2, lateReason: 'Забыл включить' }, owner)).status, 403);
    } finally {
      await pool.query(`UPDATE shifts SET opened_at = $1 WHERE id = $2`, [shiftRow.opened_at, shiftRow.id]);
      await pool.query(`UPDATE stations SET is_active = FALSE WHERE name LIKE 'Late %'`);
    }
  });

  test(160, 'перенос на занятую точку запрещён, на свободную — вместе с баром', async () => {
    const a = await rpc().club.sessions.start({ stationId: 1 });
    const b = await rpc().club.sessions.start({ stationId: 2 });
    const busy = await asApi(rpc().club.sessions.move({ id: a.id, stationId: 2 }));
    assert.equal(busy.status, 409);
    // Старый экран — номером сессии, новый — общим «за что» (ref): оба кладут товар в чек стола
    await rpc().sales.create({ sessionId: a.id, items: [{ productId: productIds[2], qty: 1 }] });
    await rpc().sales.create({ ref: { type: 'session', id: a.id }, items: [{ productId: productIds[2], qty: 1 }] });
    // В чек, которого нет у модулей, и в оплату с чеком одновременно — нельзя
    assert.equal((await asApi(rpc().sales.create({ ref: { type: 'nope', id: a.id }, items: [{ productId: productIds[2], qty: 1 }] }))).status, 400);
    assert.equal(
      (await asApi(rpc().sales.create({ ref: { type: 'session', id: a.id }, settlement: { payments: [] }, items: [{ productId: productIds[2], qty: 1 }] }))).status,
      400,
    );
    const listed = (await rpc().sales.list({})).filter((x: any) => x.ref?.type === 'session' && x.ref.id === a.id);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].refLabel, 'PS 1');
    const moved = await rpc().club.sessions.move({ id: a.id, stationId: 3 });
    assert.equal(moved.stationId, 3);
    assert.equal(moved.barAmount, 10000);
    const pv = await rpc().club.sessions.preview({ id: a.id });
    assert.equal(pv.barAmount, 10000);
    await rpc().club.sessions.close({ id: a.id, settlement: { payments: [{ method: 'cash', amount: pv.remainingToPay }] } });
    await rpc().club.sessions.cancel({ id: b.id });
  });

  test(240, 'смена не закрывается при активной сессии; закрытие считает расхождение', async () => {
    const s = await rpc().club.sessions.start({ stationId: 1 });
    await assert.rejects(rpc().shifts.close({ cashActual: 0 }), rpcFails(409, 'ACTIVE_SESSIONS'));
    await rpc().club.sessions.cancel({ id: s.id });
    // Кассир сам принимает товар на бар (без отдельного склада приход идёт прямо на бар)
    const bar0 = (await rpc().shifts.current()).shift!.barExpected![0];
    await rpc().products.moveStock({ id: bar0.productId, kind: 'in', qty: 5 });
    const cur = (await rpc().shifts.current()).shift!;
    const barExpected = cur.barExpected!;
    // Ревизия бара обязательна: без пересчёта смену не сдать
    assert.ok(barExpected.length > 0);
    assert.equal((await rpcError(rpc().shifts.close({ cashActual: 0 })))?.body.field, 'barCount');
    // Отрицательный остаток по факту (товар по программе в минусе) — понятная причина, а не «укажите наличные»
    const neg = (await rpcError(rpc().shifts.close({ cashActual: 0, barCount: [{ productId: 1, actual: -1 }] })))!;
    assert.deepEqual([neg.status, neg.body.field], [400, 'barCount']);
    assert.match(neg.body.error, /меньше нуля/);
    // Одного товара на баре оказалось на 1 меньше — недостача по цене продажи, остаток бара становится фактическим
    const first = barExpected.find((r) => r.productId === bar0.productId)!;
    const rest = barExpected.filter((r) => r.productId !== bar0.productId);
    const barCount = [{ productId: first.productId, actual: first.expected - 1 }, ...rest.map((r) => ({ productId: r.productId, actual: r.expected }))];
    const closed = await rpc().shifts.close({ cashActual: cur.expectedCash - 1000, barCount });
    assert.equal(closed.status, 'closed');
    assert.equal(closed.discrepancy, -1000);
    assert.equal(closed.barShortage, first.price);
    assert.equal(closed.barRevision!.find((r) => r.productId === first.productId)!.actual, first.expected - 1);
    const after = await pool.query(`SELECT stock_qty FROM products WHERE id = $1`, [first.productId]);
    assert.equal(after.rows[0].stock_qty, first.expected - 1);
    assert.equal((await pool.query(`SELECT 1 FROM stock_moves WHERE product_id = $1 AND kind = 'revision' AND qty_delta = -1`, [first.productId])).rowCount, 1);
    // Свою смену не принять: кассиру с правом приёма — отказ; принимает другой человек
    await pool.query(`UPDATE users SET permissions = '{"shift.confirm": true}' WHERE username = 'op'`);
    await assert.rejects(rpc().shifts.confirm({ id: closed.id }), rpcFails(403, 'OWN_SHIFT'));
    await pool.query(`UPDATE users SET permissions = '{}' WHERE username = 'op'`);
    const confirmed = await rpc(owner).shifts.confirm({ id: closed.id });
    assert.equal(confirmed.status, 'confirmed');
    // Принятая смена окончательна
    await assert.rejects(rpc(owner).shifts.confirm({ id: closed.id, cashActual: 0 }), rpcFails(409, 'SHIFT_CONFIRMED'));
  });

  test(250, 'передача смены: чек-листы из настроек, записка следующей смене, лишние пункты отбрасываются', async () => {
    const biz = await rpc(owner).settings.business();
    const put = (extra: object) => asApi(rpc(owner).settings.saveBusiness({ ...biz, ...extra }));
    assert.equal((await put({ checklistOpen: Array.from({ length: 21 }, (_, i) => `пункт ${i}`) })).status, 400);
    assert.equal((await put({ checklistOpen: ['x'.repeat(81)] })).status, 400);
    assert.equal((await asApi(rpc().settings.saveBusiness({ ...biz, checklistOpen: ['a'] }))).status, 403, 'кассир не меняет настройки');
    await rpc(owner).settings.saveBusiness({ ...biz, checklistOpen: ['Проверить джойстики', 'Пересчитать кассу'], checklistClose: ['Протереть столы'] });

    const h0 = await rpc().shifts.handover();
    assert.deepEqual(h0.checklistOpen, ['Проверить джойстики', 'Пересчитать кассу']);

    const opened = await rpc().shifts.open({ cashStart: 0, checklist: ['Пересчитать кассу', 'Чужой пункт', '<b>взлом</b>'] });
    assert.deepEqual(opened.checklist.open, ['Пересчитать кассу']);
    assert.deepEqual((await summary(operator)).shift.checklist, { done: 1, total: 2 }, 'пульт видит отметки чек-листа');
    const note = 'PS 3 — сломан джойстик. <script>alert(1)</script>';
    await assert.rejects(rpc().shifts.close({ cashActual: 0, handoverNote: 'я'.repeat(1001) }), rpcFails(400, 'VALIDATION', 'handoverNote'));
    const barCount = (await rpc().shifts.current()).shift!.barExpected!.map((r) => ({ productId: r.productId, actual: r.expected }));
    const closed = await rpc().shifts.close({ cashActual: 0, handoverNote: note, checklist: ['Протереть столы', 'Протереть столы', 'Нет такого'], barCount });
    assert.equal(closed.barShortage, 0);
    assert.deepEqual(closed.checklist, { open: ['Пересчитать кассу'], close: ['Протереть столы'] });
    assert.equal(closed.handoverNote, note);

    // Следующий кассир видит записку как есть (это просто текст — на экране он экранируется)
    const h1 = await rpc().shifts.handover();
    assert.equal(h1.note?.text, note);
    assert.equal(h1.note?.shiftId, closed.id);
    assert.ok(h1.note?.closedAt instanceof Date, 'дата — датой');
    await rpc(owner).settings.saveBusiness({ ...biz, checklistOpen: [], checklistClose: [] });
  });
  test(280, 'владелец не запускает и не останавливает время, не ведёт сессии — только наблюдает', async () => {
    const start = await asApi(rpc(owner).club.sessions.start({ stationId: 3 }));
    assert.equal(start.status, 403);
    // Смену открывает и сдаёт кассир, бар продаёт кассир — владелец только проверяет
    await assert.rejects(rpc(owner).shifts.open({ cashStart: 0 }), rpcFails(403));
    await rpc().shifts.open({ cashStart: 0 });
    await assert.rejects(rpc(owner).shifts.close({ cashActual: 0 }), rpcFails(403));
    assert.equal((await asApi(rpc(owner).sales.create({ items: [{ productId: productIds[2], qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 5000 }] } }))).status, 403);
    // Сотрудника с открытой сменой не отключить — смена осталась бы ничьей
    const opId = (await pool.query(`SELECT id FROM users WHERE username = 'op'`)).rows[0].id;
    assert.equal((await asApi(rpc(owner).users.setActive({ id: opId, isActive: false }))).data.code, 'SHIFT_OPEN');
    const s = await rpc().club.sessions.start({ stationId: 3 });
    // Точку с идущей сессией не выключить
    const st3 = (await rpc(admin).club.stations.list()).find((x) => x.id === 3)!;
    const off = await rpcError(rpc(admin).club.stations.save({ id: 3, name: st3.name, zone: st3.zone, hourlyRate: st3.hourlyRate, groupEnabled: false, isActive: false, sortOrder: st3.sortOrder, icon: st3.icon }));
    assert.equal(off?.body.code, 'ACTIVE_SESSIONS');
    await age(s.id, 30);
    assert.equal((await asApi(rpc(owner).club.sessions.pause({ id: s.id }))).data.code, 'OWNER_NO_SESSIONS');
    assert.equal((await asApi(rpc(owner).club.sessions.cancel({ id: s.id, reason: 'тест' }))).data.code, 'OWNER_NO_SESSIONS');
    // Аварийной остановки владельцем больше нет — останавливает администратор или кассир
    assert.equal((await asApi(rpc(owner).club.sessions.close({ id: s.id, payRest: 'cash', emergencyReason: 'Поломка приставки' }))).status, 403);
    // Скидки, расходы, отмена операций, приход товара — тоже не владелец
    const me = await rpc(owner).auth.me();
    for (const perm of ['session.close', 'session.void', 'discount.apply', 'expenses.manage', 'bar.sell', 'sales.refund', 'visits.manage']) {
      assert.ok(!(me.permissions as string[]).includes(perm), `у владельца нет ${perm}`);
    }
    for (const perm of ['reports.view', 'audit.view', 'staff.manage', 'settings.manage', 'shift.confirm', 'debts.approve', 'bar.manage']) {
      assert.ok((me.permissions as string[]).includes(perm), `у владельца есть ${perm}`);
    }
    assert.equal((await asApi(rpc(owner).products.receipts.create({ items: [{ productId: productIds[2], qty: 1, unitCost: 1000 }] }))).data.code, 'OWNER_HANDS_OFF');
    const closed = await rpc(admin).club.sessions.close({ id: s.id, payRest: 'cash' });
    assert.equal(closed.totalAmount, 20000);
  });

  test(900, 'длинная сессия не закрывается без подтверждения суммы', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const free = (await rpc().club.stations.list()).find((x) => x.isActive && !x.activeSession)!;
    const s = await rpc().club.sessions.start({ stationId: free.id });
    await age(s.id, 6 * 60 + 5);
    const amount = (await rpc().club.sessions.preview({ id: s.id })).totalAmount;
    const body = { settlement: { payments: [{ method: 'cash' as const, amount }] } };
    const no = await asApi(rpc().club.sessions.close({ ...body, id: s.id }));
    assert.equal(no.status, 400);
    assert.equal(no.data.code, 'LONG_SESSION');
    assert.equal((await rpc().club.stations.list()).find((x) => x.id === free.id)?.activeSession?.id, s.id, 'сессия всё ещё идёт');
    const yes = await rpc().club.sessions.close({ id: s.id, ...body, longConfirmed: true });
    assert.equal(yes.totalAmount, amount);
  });
}
