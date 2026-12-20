import assert from 'node:assert/strict';
import { pool, owner, admin, operator, rpc, rpcFails, test, type RpcFailure } from './kit.js';

/** Расходы и зарплата */
export default function expensesPayrollTests() {

  test(180, 'расходы (серверные функции): права, запись в смену, список с отбором, удаление, живая тема, аудит', async () => {
    const shiftId = (await rpc().shifts.current()).shift!.id;
    const liveLib = await import('../core/live/index.js');
    const topics: string[] = [];
    const sub = liveLib.subscribe(1, undefined, (ev) => topics.push(...ev.topics));
    // Без права — 403; неверная сумма — 400 под полем, текстом схемы
    await assert.rejects(rpc(operator).expenses.create({ amount: 100, category: 'rent', paymentMethod: 'card' }), rpcFails(403, 'FORBIDDEN'));
    await assert.rejects(rpc(admin).expenses.create({ amount: 0, category: 'rent', paymentMethod: 'card' }), (e: RpcFailure) => rpcFails(400, 'VALIDATION', 'amount')(e) && e.message === 'Сумма должна быть больше нуля');
    // Запись: в открытую смену, комментарий без пробелов по краям
    const created = await rpc(admin).expenses.create({ amount: 1500, category: 'rent', paymentMethod: 'card', comment: '  Аренда  ' });
    assert.equal(created.shiftId, shiftId);
    const list = await rpc(admin).expenses.list({});
    const row = list.rows.find((r) => r.id === created.id)!;
    assert.equal(row.comment, 'Аренда');
    assert.equal(row.createdBy, 'Админ');
    assert.ok(row.createdAt instanceof Date, 'дата — датой');
    assert.equal(list.total, list.cash + list.card);
    assert.equal(list.card, list.rows.filter((r) => r.paymentMethod === 'card').reduce((a, r) => a + r.amount, 0));
    // Отбор по категории, способу оплаты и смене
    const rent = await rpc(owner).expenses.list({ category: 'rent' });
    assert.ok(rent.rows.length > 0 && rent.rows.every((r) => r.category === 'rent'));
    assert.deepEqual(rent.byCategory.map((c) => c.category), ['rent']);
    assert.ok((await rpc(admin).expenses.list({ method: 'cash' })).rows.every((r) => r.paymentMethod === 'cash'));
    assert.ok((await rpc(admin).expenses.list({ shiftId })).rows.some((r) => r.id === created.id));
    await assert.rejects(rpc(admin).expenses.list({ from: '19.12.2026' }), rpcFails(400, 'VALIDATION', 'from'));
    // Удаление мягкое и с аудитом; второй раз — 404
    assert.deepEqual(await rpc(admin).expenses.remove({ id: created.id }), { ok: true });
    assert.ok(!(await rpc(admin).expenses.list({})).rows.some((r) => r.id === created.id));
    await assert.rejects(rpc(admin).expenses.remove({ id: created.id }), rpcFails(404));
    const actions = (await pool.query(`SELECT action FROM audit_log WHERE entity = 'expense' AND entity_id = $1 ORDER BY id`, [created.id])).rows.map((r) => r.action);
    assert.deepEqual(actions, ['expense.create', 'expense.delete']);
    // Расход сданной смены не удаляется
    const closed = await pool.query<{ id: number }>(`SELECT id FROM shifts WHERE business_id = 1 AND status <> 'open' ORDER BY id LIMIT 1`);
    if (closed.rows[0]) {
      const old = await pool.query<{ id: number }>(`INSERT INTO expenses (business_id, amount, category, payment_method, comment, shift_id, created_by) VALUES (1, 700, 'other', 'cash', 'старое', $1, (SELECT id FROM users WHERE username = 'adm')) RETURNING id`, [closed.rows[0].id]);
      await assert.rejects(rpc(admin).expenses.remove({ id: old.rows[0].id }), (e: RpcFailure) => e.status === 400 && e.message === 'Расход уже вошёл в сданную смену');
      await pool.query('DELETE FROM expenses WHERE id = $1', [old.rows[0].id]);
    }
    liveLib.flushLive();
    sub.unsubscribe();
    assert.ok(topics.includes('expenses'), `темы: ${topics.join(', ')}`);
  });

  test(620, 'зарплата: оклад, смены, процент мастера, премии и штрафы, аванс из кассы, выплата остатка, права', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date()).slice(0, 7);
    await assert.rejects(rpc().payroll.list({ month }), rpcFails(403), 'кассир чужие зарплаты не видит');
    await assert.rejects(rpc(admin).payroll.list({ month }), rpcFails(403), 'администратору право выдают отдельно');
    await assert.rejects(rpc(owner).payroll.list({ month: '2026-13' }), rpcFails(400, 'VALIDATION', 'month'));

    const opId = (await pool.query(`SELECT id FROM users WHERE username = 'op'`)).rows[0].id;
    const ownerId = (await pool.query(`SELECT id FROM users WHERE username = 'owner'`)).rows[0].id;
    await assert.rejects(rpc(owner).payroll.setRates({ userId: ownerId, monthly: 1, perShift: 0 }), rpcFails(400), 'владельцу зарплату не считают');
    await rpc(owner).payroll.setRates({ userId: opId, monthly: 3_000_000, perShift: 100_000 });

    const view = await rpc(owner).payroll.list({ month });
    assert.ok(!view.rows.some((r) => r.username === 'owner'));
    let op = view.rows.find((r) => r.userId === opId)!;
    assert.ok(op.shifts >= 1, 'смены, которые кассир открыл в этом месяце');
    assert.equal(op.accrued, 3_000_000 + 100_000 * op.shifts);
    // Мастер: процент с оплаченных визитов месяца
    const m1 = view.rows.find((r) => r.username === 'master1')!;
    const c = (await pool.query(`SELECT COALESCE(SUM(v.commission_amount), 0)::int AS c FROM visits v JOIN users u ON u.id = v.master_id WHERE u.username = 'master1' AND v.status = 'done'`)).rows[0].c;
    assert.equal(m1.commission, c);
    assert.ok(m1.commission > 0);

    // Премия и штраф — с причиной
    await assert.rejects(rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'bonus', amount: 200_000 }), rpcFails(400, 'VALIDATION', 'note'));
    await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'bonus', amount: 200_000, note: 'Лучшая смена' });
    await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'penalty', amount: 50_000, note: 'Опоздание' });
    // Аванс наличными — расход «Зарплата» в кассе смены
    await assert.rejects(rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'advance', amount: 500_000 }), rpcFails(400, 'VALIDATION', 'method'));
    const adv = await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'advance', amount: 500_000, method: 'cash' });
    const exp = (await pool.query(`SELECT e.category, e.payment_method, e.shift_id, e.amount::int AS amount FROM expenses e JOIN payroll_entries p ON p.expense_id = e.id WHERE p.id = $1`, [adv.id])).rows[0];
    assert.deepEqual([exp.category, exp.payment_method, exp.amount, exp.shift_id !== null], ['salary', 'cash', 500_000, true]);
    op = adv;
    const accrued = 3_000_000 + 100_000 * op.shifts + 200_000 - 50_000;
    assert.equal(op.accrued, accrued);
    assert.equal(op.due, accrued - 500_000);

    // Выплатить больше остатка нельзя; остаток — переводом
    await assert.rejects(rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'payout', amount: op.due + 1, method: 'card' }), rpcFails(400, 'OVERPAY', 'amount'));
    const paid = await rpc(owner).payroll.addEntry({ userId: opId, month, kind: 'payout', amount: op.due, method: 'card' });
    assert.equal(paid.due, 0);

    // Аванс отменили — деньги вернулись в кассу (расход удалён), остаток снова к выплате
    const after = await rpc(owner).payroll.voidEntry({ id: adv.id });
    assert.equal(after?.due, 500_000);
    assert.ok((await pool.query('SELECT deleted_at FROM expenses e JOIN payroll_entries p ON p.expense_id = e.id WHERE p.id = $1', [adv.id])).rows[0].deleted_at);
    await assert.rejects(rpc(owner).payroll.voidEntry({ id: adv.id }), rpcFails(409, 'VOIDED'));
    // Запись о деньгах — с датой, отменённая — с датой отмены (датами, а не строками)
    const advRow = (await rpc(owner).payroll.list({ month })).rows.find((r) => r.userId === opId)!.entries.find((e) => e.id === adv.id)!;
    assert.ok(advRow.createdAt instanceof Date && advRow.voidedAt instanceof Date);

    // Своя зарплата — каждому, без чужих
    const me = await rpc().payroll.mine({ month });
    assert.equal(me.row?.userId, opId);
    assert.equal(me.row?.due, 500_000);
    assert.equal((await rpc().payroll.mine({})).month, month, 'без месяца — текущий');
    assert.equal(JSON.stringify(me).includes('master1'), false);
  });
}
