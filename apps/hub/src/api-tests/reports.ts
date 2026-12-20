import assert from 'node:assert/strict';
import { base, pool, appPool, owner, admin, operator, rpc, report, summary, asApi, rpcFails, test, type RpcFailure } from './kit.js';

/** Отчёты, «только что», поиск, объявления */
export default function reportsTests() {

  test(190, 'отчёт: каналы сходятся с выручкой, долгами и расходами', async () => {
    await rpc(admin).expenses.create({ amount: 4000, category: 'purchase', paymentMethod: 'cash', comment: 'Вода' });
    await rpc(owner).shifts.cashMovement({ kind: 'withdrawal', amount: 20000, comment: 'Инкассация' });
    const rep = await report(owner, { shift: 'current' });
    const k = rep.kpi;
    // Выручка = оплаты сессий и бара (наличные + карта) + новые долги из сессий и бара
    const paidForSales = rep.cash.sessions + rep.cash.bar + rep.card.sessions + rep.card.bar + rep.cash.refunds + rep.card.refunds;
    assert.equal(k.revenue, paidForSales + rep.debts.issuedFromSessions + rep.debts.issuedFromBar);
    // Чистые наличные = наличные поступления − наличные расходы
    assert.equal(k.cashNet, rep.cash.totalIn - rep.cash.expenses);
    assert.equal(rep.cash.expenses, 4000);
    assert.equal(rep.debts.repaidCash, 5000);

    const sum = await summary(operator);
    assert.equal(sum.shift.revenue, k.revenue);
    const shift = await rpc().shifts.current();
    assert.equal(shift.shift?.expectedCash, 100000 + rep.cash.totalIn - 4000 - 20000);
  });

  test(200, '«только что» на пульте: последние события по модулям, новые сверху', async () => {
    const r = await rpc(owner).reports.activity({ limit: 50 });
    assert.ok(r.rows.length > 0);
    const kinds = new Set(r.rows.map((x: any) => x.kind));
    assert.ok(kinds.has('start') && kinds.has('close'), [...kinds].join(','));
    const times = r.rows.map((x: any) => new Date(x.at).getTime());
    assert.deepEqual(times, [...times].sort((a, b) => b - a));
    const start = r.rows.find((x: any) => x.kind === 'start')!;
    assert.ok(start.place && start.by);
    // Лимит соблюдается, кривой лимит не ломает запрос
    assert.equal((await rpc().reports.activity({ limit: 2 })).rows.length, 2);
    assert.equal((await asApi(rpc().reports.activity({ limit: 'abc' as never }))).status, 400);
  });

  test(210, 'быстрый поиск: клиенты, точки, сессия по номеру, товары; ввод не превращается в шаблон', async () => {
    const r = await rpc(owner).search.find({ q: "PS" });
    assert.ok(r.stations.some((x: any) => x.name === 'PS 1'));
    assert.ok(r.products.length === 0 || r.products.every((x: any) => /ps/i.test(x.name)));
    const prod = await rpc().search.find({ q: "col" });
    assert.ok(prod.products.some((x: any) => x.name === 'Cola'));
    // «%» и «_» ищутся как обычные символы, а не «что угодно»
    const wild = await rpc(owner).search.find({ q: "%%" });
    assert.deepEqual([wild.customers.length, wild.stations.length, wild.products.length], [0, 0, 0]);
    const under = await rpc(owner).search.find({ q: "__" });
    assert.deepEqual([under.customers.length, under.stations.length], [0, 0]);
    // Сессия по номеру
    const sid = (await pool.query(`SELECT id FROM sessions WHERE business_id = 1 ORDER BY id DESC LIMIT 1`)).rows[0].id;
    const byId = await rpc(owner).search.find({ q: `#${sid}` });
    assert.equal(byId.sessions[0]?.id, sid);
    // Слишком короткий запрос — пусто; длинный обрезается, но не ломает запрос
    assert.deepEqual(await rpc().search.find({ q: "a" }), { customers: [], stations: [], sessions: [], products: [] });
    assert.ok(Array.isArray((await rpc().search.find({ q: 'я'.repeat(500) })).customers));
    // Без входа — нельзя
    assert.equal((await fetch(`${base}/rpc/search/find`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"json":{"q":"PS"}}' })).status, 401);
  });

  test(260, 'объявления: пишет и снимает владелец, читают все; лимиты и срок', async () => {
    const ann = (t = operator) => rpc(t).pult.announcements;
    await assert.rejects(ann().create({ text: 'Кассир не пишет' }), rpcFails(403));
    await assert.rejects(ann(owner).create({ text: '   ' }), (e: RpcFailure) => rpcFails(400, 'VALIDATION', 'text')(e) && e.message === 'Напишите текст объявления');
    await assert.rejects(ann(owner).create({ text: 'я'.repeat(501) }), rpcFails(400, 'VALIDATION', 'text'));
    await assert.rejects(ann(owner).create({ text: 'ok', days: 31 }), rpcFails(400, 'VALIDATION', 'days'));
    const a = await ann(owner).create({ text: 'С понедельника PS 5 — 20 000/час', days: 7 });
    assert.ok(a.expiresAt instanceof Date && a.createdAt instanceof Date, 'даты — датами');
    const list = await ann().list();
    assert.ok(list.rows.some((r) => r.id === a.id && r.text.startsWith('С понедельника')));
    // Истёкшее не показывается
    const old = await ann(owner).create({ text: 'Старое' });
    await pool.query(`UPDATE announcements SET expires_at = now() - interval '1 minute' WHERE id = $1`, [old.id]);
    assert.ok(!(await ann().list()).rows.some((r) => r.id === old.id));
    // Снять может только владелец; снятое пропадает, повторно — 404; в базе остаётся с отметкой
    await assert.rejects(ann().remove({ id: a.id }), rpcFails(403));
    assert.deepEqual(await ann(owner).remove({ id: a.id }), { ok: true });
    await assert.rejects(ann(owner).remove({ id: a.id }), rpcFails(404));
    assert.ok(!(await ann().list()).rows.some((r) => r.id === a.id));
    assert.ok((await pool.query('SELECT deleted_at FROM announcements WHERE id = $1', [a.id])).rows[0].deleted_at);
    // Роль приложения не может удалить запись физически
    await assert.rejects(appPool.query('DELETE FROM announcements WHERE id = $1', [a.id]));
  });
}
