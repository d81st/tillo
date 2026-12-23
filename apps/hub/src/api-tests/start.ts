import assert from 'node:assert/strict';
import { operator, rpc, rpcFails, test } from './kit.js';
import { newBusiness } from './money.kit.js';

/** «С чего начать» у нового бизнеса (учебник, глава 64) */
export default function startTests() {
  test(881, 'первые шаги: у каждой отрасли свои, отмечаются по данным, после первой оплаты исчезают', async () => {
    const own = { salon: ['services', 'master'], cafe: ['menu', 'tables'], shop: ['goods'], hotel: ['rooms'], school: ['courses'], pc_club: ['app'], game_club: ['stations'] } as const;
    const module = { pc_club: 'pchall', game_club: 'stations' } as Record<string, string>;
    for (const [industry, keys] of Object.entries(own)) {
      const t = await newBusiness(['bar', 'shifts', module[industry] ?? industry], industry as never);
      const steps = await t.owner.start.steps();
      assert.deepEqual(steps.map((s) => [s.key, s.done]), [...keys.map((k) => [k, false]), ['cashier', true], ['first', false]], industry);
      // Наружу — только то, что показать: условия базы остаются на сервере
      for (const s of steps) assert.ok(Object.keys(s).every((k) => ['key', 'title', 'hint', 'to', 'action', 'alt', 'done'].includes(k)) && typeof s.done === 'boolean');
    }
    const t = await newBusiness(['bar', 'shifts', 'salon'], 'salon');
    const done = async () => (await t.owner.start.steps()).filter((s) => s.done).map((s) => s.key);
    await t.owner.salon.services.save({ name: 'Стрижка', price: 50_000, durationMin: 30 });
    assert.deepEqual(await done(), ['services', 'cashier']);
    await assert.rejects(rpc(operator).start.steps(), rpcFails(403));
    const { id } = await t.owner.products.save({ name: 'Шампунь', price: 30_000, category: '', costPrice: 0, stockQty: 5, trackStock: true });
    await t.a.shifts.open({ cashStart: 0 });
    await t.a.sales.create({ items: [{ productId: id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 30_000 }] } });
    assert.deepEqual(await t.owner.start.steps(), []);
  });
}
