import assert from 'node:assert/strict';
import { owner, pool, rpc, rpcFails, test } from './kit.js';
import { newBusiness } from './money.kit.js';

/** «Я сам работаю за кассой»: владелец-одиночка (учебник, глава 65) */
export default function ownerWorksTests() {
  const cash = (amount: number) => ({ settlement: { payments: [{ method: 'cash' as const, amount }] } });

  test(891, 'владелец сам за кассой: выключено — смотрит, включил — смена, продажа, склад, стол, долги; выключил — снова смотрит', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts', 'stations', 'expenses']);
    const me = t.owner;
    const { id } = await me.products.save({ name: 'Чай', price: 10_000, category: '', costPrice: 0, stockQty: 50, trackStock: true });
    const station = await me.club.stations.save({ name: 'Стол', zone: '', hourlyRate: 60_000 });
    const who = (await t.a.customers.create({ name: 'Гость', phone: `+99893${String(2_000_000 + t.id).slice(-7)}`, consent: true })).id;
    const sell = () => me.sales.create({ items: [{ productId: id, qty: 1 }], ...cash(10_000) });
    const watching = async () => {
      assert.equal((await me.auth.me()).ownerWorks, false);
      await assert.rejects(me.shifts.open({ cashStart: 0 }), rpcFails(403));
      await assert.rejects(sell(), rpcFails(403));
      await assert.rejects(me.products.moveStock({ id, kind: 'in', qty: 1 }), rpcFails(403, 'OWNER_HANDS_OFF'));
      await assert.rejects(me.club.sessions.start({ stationId: station.id, mode: 'unlimited' }), rpcFails(403));
    };
    await watching();

    // Решает только сам владелец: администратор ему прав не добавит и не отнимет
    await assert.rejects(t.admin.settings.ownerWorks({ on: true }), rpcFails(403));
    await assert.rejects(t.a.settings.ownerWorks({ on: true }), rpcFails(403));

    const before = (await me.auth.me()).permissions;
    await me.settings.ownerWorks({ on: true });
    await me.settings.ownerWorks({ on: true });
    const now = await me.auth.me();
    assert.equal(now.ownerWorks, true);
    assert.ok(before.every((p) => now.permissions.includes(p)), 'своих прав владелец не теряет');
    for (const p of ['shift.open', 'shift.close', 'bar.sell', 'session.start', 'session.close', 'debts.manage', 'expenses.manage'] as const) assert.ok(now.permissions.includes(p), p);

    // Весь день одного человека
    await me.shifts.open({ cashStart: 5_000 });
    await sell();
    await me.products.moveStock({ id, kind: 'in', qty: 3 });
    const s = await me.club.sessions.start({ stationId: station.id, mode: 'time', minutes: 60 });
    await me.club.sessions.close({ id: s.id, payRest: 'cash' });
    await me.debts.create({ customerId: who, amount: 20_000, reason: 'в долг' });
    await me.debts.pay({ id: who, amount: 20_000, method: 'cash' });
    await me.expenses.create({ amount: 4_000, category: 'other', paymentMethod: 'cash', comment: '' });
    // Своё погашение проверить больше некому — утверждает сам
    const pay = (await pool.query(`SELECT id FROM payments WHERE business_id = $1 AND source = 'debt'`, [t.id])).rows[0].id;
    assert.equal((await me.debts.approve({ paymentIds: [pay] })).approved, 1);

    // Со своей открытой сменой права не снять: сдать её было бы некому
    await assert.rejects(me.settings.ownerWorks({ on: false }), rpcFails(409, 'SHIFT_OPEN'));
    const total = 5_000 + 10_000 + 60_000 + 20_000 - 4_000;
    const barCount = (await me.products.list()).map((p) => ({ productId: p.id, actual: p.stockQty }));
    const closed = await me.shifts.close({ cashActual: total, barCount });
    assert.equal(closed.expectedCash, total);
    assert.equal((await me.shifts.confirm({ id: closed.id })).status, 'confirmed');

    await me.settings.ownerWorks({ on: false });
    await watching();
    const log = await pool.query(`SELECT new_value FROM audit_log WHERE business_id = $1 AND action = 'settings.owner_works' ORDER BY id`, [t.id]);
    assert.deepEqual(log.rows.map((r) => r.new_value), [{ on: true }, { on: false }]);
  });

  test(892, 'владелец сам за кассой: «четыре глаза» у остальных и чужие бизнесы не тронуты', async () => {
    const t = await newBusiness(['bar', 'shifts', 'debts']);
    await t.owner.settings.ownerWorks({ on: true });
    // Администратор свою смену по-прежнему не принимает
    await t.admin.shifts.open({ cashStart: 0 });
    // Чужая открытая смена выключить не мешает
    await t.owner.settings.ownerWorks({ on: false });
    await t.owner.settings.ownerWorks({ on: true });
    const closed = await t.admin.shifts.close({ cashActual: 0, barCount: [] });
    await assert.rejects(t.admin.shifts.confirm({ id: closed.id }), rpcFails(403, 'OWN_SHIFT'));
    await t.owner.shifts.confirm({ id: closed.id });
    // Кассир прав не получил, владелец другого бизнеса — тоже
    assert.equal((await t.a.auth.me()).ownerWorks, false);
    const other = await rpc(owner).auth.me();
    assert.deepEqual([other.ownerWorks, other.permissions.includes('bar.sell')], [false, false]);
    // «С чего начать»: включил — кассир уже не нужен, и подсказка говорит о нём самом
    const steps = await t.owner.start.steps();
    assert.equal(steps.find((x) => x.key === 'cashier')?.done, true);
    assert.match(steps.at(-1)!.hint, /здесь, на пульте/);
  });
}
