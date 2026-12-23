import assert from 'node:assert/strict';
import { pool, type RpcFailure } from './kit.js';
import { random } from './evening.js';
import { newBusiness, type Rpc } from './money.kit.js';

/** Случайный день кафе, магазина, гостиницы, салона, учебного центра и турниров (учебник, главы 62 и 66): своя бухгалтерия рядом с кассой, как в evening.ts */

export type Trade = 'cafe' | 'shop' | 'hotel' | 'salon' | 'school' | 'tournaments';
type Method = 'cash' | 'card';
const MODULES: Record<Trade, string[]> = {
  cafe: ['bar', 'shifts', 'debts', 'expenses', 'cafe'],
  shop: ['bar', 'shifts', 'debts', 'expenses', 'shop'],
  hotel: ['bar', 'shifts', 'debts', 'expenses', 'hotel'],
  salon: ['bar', 'shifts', 'debts', 'expenses', 'salon'],
  school: ['bar', 'shifts', 'debts', 'expenses', 'school'],
  tournaments: ['bar', 'shifts', 'debts', 'expenses', 'stations'],
};

export async function tradeDay(trade: Trade, seed: number, steps: number): Promise<Record<string, number>> {
  const r = random(seed);
  const t = await newBusiness(MODULES[trade], trade === 'tournaments' ? 'game_club' : trade);
  await t.owner.settings.saveBusiness({ name: 'День', phone: '', address: '', openTime: '10:00', closeTime: '02:00', creditLimitNormal: 1_000_000_000, creditLimitReliable: 1_000_000_000 });
  await t.owner.loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
  const tills: Rpc[] = [t.a, t.b, t.admin];
  if (seed % 2 === 0) {
    await t.owner.settings.ownerWorks({ on: true });
    tills.push(t.owner);
  }
  const products: Array<{ id: number; price: number }> = [];
  const stock = new Map<number, number>();
  for (const price of [3_333, 12_000, 25_500]) {
    const { id } = await t.owner.products.save({ name: `Товар ${price}`, price, category: 'Меню', costPrice: 1_000, stockQty: 900, trackStock: true });
    products.push({ id, price });
    stock.set(id, 900);
  }
  const people: number[] = [];
  for (let i = 0; i < 4; i++) people.push((await t.a.customers.create({ name: `Клиент ${i}`, phone: `+99895${String(1_000_000 + t.id * 10 + i).slice(-7)}`, consent: true })).id);

  let cash = 50_000;
  let card = 0;
  let revenue = 0;
  const debt = new Map(people.map((p) => [p, 0]));
  const points = new Map(people.map((p) => [p, 0]));
  const add = (m: Map<number, number>, k: number, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const take = (m: Method, n: number) => (m === 'cash' ? (cash += n) : (card += n));
  const checks: number[] = [];
  const done: Record<string, number> = {};
  const log: string[] = [];
  await t.a.shifts.open({ cashStart: 50_000 });

  /** Скидка, баллы, деньги вперемешку и остаток в долг */
  const howToPay = () => ({ who: r.pick(people), percent: r.chance(0.3) ? r.pick([5, 17, 50]) : 0, redeem: r.chance(0.3), lend: r.chance(0.25), method: r.pick(['cash', 'card'] as const), cut: r.next() });
  type Pay = ReturnType<typeof howToPay>;
  const parts = (due: number, p: Pay) => {
    const money = p.lend ? Math.floor(due * p.cut) : due;
    return { settlement: { payments: money > 0 ? [{ method: p.method, amount: money }] : [], ...(money < due ? { debt: { customerId: p.who } } : {}) }, money, lent: due - money };
  };
  const booked = (p: Pay, x: ReturnType<typeof parts>, redeem: number, earned: number) => {
    take(p.method, x.money);
    add(debt, p.who, x.lent);
    assert.equal(earned, Math.floor((x.money * 5) / 100));
    add(points, p.who, earned - redeem);
  };
  const saleOf = async (id: number, table: string) => (await pool.query(`SELECT sale_id FROM ${table} WHERE id = $1`, [id])).rows[0].sale_id as number;

  /* ---------- Общее для всех: возврат, удаление, долги, расходы ---------- */
  const common: Record<string, () => Promise<unknown>> = {
    возврат: async () => {
      const id = r.pick(checks);
      if (!id) return false;
      const by = r.pick(tills);
      const method = r.pick(['cash', 'card'] as const);
      const info = await by.sales.returnInfo({ id });
      const free = info.items.filter((i) => i.qty > i.returnedQty);
      if (info.blocker || !free.length) return false;
      const items = free.map((i) => ({ i, qty: r.int(1, i.qty - i.returnedQty) }));
      const x = await by.sales.createReturn({ id, items: items.map(({ i, qty }) => ({ saleItemId: i.id, qty, restock: true })), method, reason: 'не то' });
      // Вернули всё — вернулся весь чек кафе, вместе с обслуживанием; часть — в той же доле. В чеке гостиницы товары — только часть
      const back = (await pool.query(`SELECT s.total, (SELECT SUM(amount) FROM sale_items WHERE sale_id = s.id) AS goods, (SELECT SUM(total) FROM sale_returns WHERE sale_id = s.id) AS returned,
        (SELECT SUM(ri.amount) FROM sale_return_items ri JOIN sale_returns sr ON sr.id = ri.return_id WHERE sr.sale_id = s.id) AS items FROM sales s WHERE s.id = $1`, [id])).rows[0];
      const whole = Number(trade === 'hotel' ? back.goods : back.total);
      assert.equal(Number(back.returned), Number(back.goods) ? Math.round((whole * Number(back.items)) / Number(back.goods)) : 0, `возврат по чеку ${id}`);
      take(method, -x.money);
      revenue -= x.total;
      for (const { i, qty } of items) add(stock, i.productId, qty);
      await syncPoints(id);
    },
    удаление: async () => {
      const id = r.pick(checks);
      if (!id) return false;
      const row = (await pool.query(`SELECT total, ref_type, (SELECT json_agg(json_build_object('id', product_id, 'qty', qty)) FROM sale_items WHERE sale_id = s.id) AS items FROM sales s WHERE id = $1`, [id])).rows[0];
      const pays = (await pool.query(`SELECT method, SUM(amount) AS n FROM payments WHERE sale_id = $1 AND voided_at IS NULL GROUP BY 1`, [id])).rows;
      const lent = (await pool.query('SELECT customer_id, SUM(amount - written_off) AS n FROM debts WHERE sale_id = $1 AND voided_at IS NULL GROUP BY 1', [id])).rows;
      await t.admin.sales.remove({ id, reason: 'ошибка' });
      checks.splice(checks.indexOf(id), 1);
      revenue -= Number(row.total);
      for (const p of pays) take(p.method, -Number(p.n));
      for (const d of lent) add(debt, d.customer_id, -Number(d.n));
      for (const i of row.items ?? []) add(stock, i.id, i.qty);
      await syncPoints(id);
    },
    'вернули долг': async () => {
      const who = r.pick(people);
      if (debt.get(who)! <= 0) return false;
      const [amount, method] = [r.int(1, debt.get(who)!), r.pick(['cash', 'card'] as const)];
      await r.pick(tills).debts.pay({ id: who, amount, method });
      add(debt, who, -amount);
      take(method, amount);
    },
    списание: async () => {
      const who = r.pick(people);
      if (debt.get(who)! <= 0 || r.chance(0.5)) return false;
      add(debt, who, -(await t.admin.debts.writeOff({ id: who, amount: r.int(1, debt.get(who)!), reason: 'не вернёт' })).writtenOff);
    },
    расход: async () => {
      const [amount, method] = [r.int(1, 30_000), r.pick(['cash', 'card'] as const)];
      await r.pick(tills).expenses.create({ amount, category: 'other', paymentMethod: method, comment: '' });
      if (method === 'cash') cash -= amount;
    },
  };
  const seen = new Map<number, number>();
  /** Баллы за возврат сервер делит сам — их (и только их) берём из журнала баллов */
  const syncPoints = async (saleId: number) => {
    for (const e of (await pool.query(`SELECT id, customer_id, delta FROM loyalty_entries WHERE sale_id = $1 AND kind = 'adjust' AND id > $2 ORDER BY id`, [saleId, seen.get(saleId) ?? 0])).rows) {
      add(points, e.customer_id, Number(e.delta));
      seen.set(saleId, e.id);
    }
  };

  /* ---------- Дело отрасли ---------- */
  const own: Record<string, () => Promise<unknown>> = {};
  /** Своя сверка отрасли — после каждого шага */
  let check: (same: (what: string, got: number, want: number) => void) => Promise<void> = async () => {};
  if (trade === 'cafe') {
    await t.owner.cafe.settings.save({ servicePct: 12 });
    const tables: number[] = [];
    for (let i = 0; i < 4; i++) tables.push((await t.owner.cafe.tables.save({ name: `Т${i}` })).id);
    const open = new Map<number, number>();
    let tips = 0;
    own.стол = async () => {
      const o = await r.pick(tills).cafe.orders.open({ tableId: r.chance(0.7) ? r.pick(tables) : undefined, guests: 2 });
      open.set(o.id, 0);
    };
    own.блюдо = async () => {
      const id = r.pick([...open.keys()]);
      if (!id) return false;
      const [p, qty] = [r.pick(products), r.int(1, 3)];
      await r.pick(tills).cafe.orders.addItem({ id, productId: p.id, qty });
      open.set(id, open.get(id)! + p.price * qty);
    };
    own.оплата = async () => {
      const id = r.pick([...open.keys()].filter((k) => open.get(k)! > 0));
      if (!id) return false;
      const by = r.pick(tills);
      const p = howToPay();
      await by.cafe.orders.send({ id }).catch(() => {});
      const o = await by.cafe.orders.get({ id });
      const gross = open.get(id)!;
      // Скидка вверх до 100 сум, обслуживание до 100 сум — правила заведения, а не догадка: сверяем с ответом
      const discount = p.percent ? Math.min(gross, Math.ceil((gross * p.percent) / 100 / 100) * 100) : 0;
      const redeem = p.redeem ? Math.min(points.get(p.who)!, Math.floor((gross - discount) / 2)) : 0;
      const base = gross - discount - redeem;
      const due = base + (o.tableId ? Math.round((base * 12) / 100 / 100) * 100 : 0);
      const x = parts(due, p);
      const tip = r.chance(0.4) ? { amount: r.int(1, 9_000), method: r.pick(['cash', 'card'] as const) } : undefined;
      const paid = await by.cafe.orders.pay({ id, settlement: x.settlement, tip, discount: discount ? { percent: p.percent, reason: 'гость' } : undefined, loyalty: { customerId: p.who, redeem } });
      assert.equal(paid.due, due);
      open.delete(id);
      booked(p, x, redeem, paid.pointsEarned);
      revenue += due;
      if (tip) {
        take(tip.method, tip.amount);
        tips += tip.amount;
      }
      checks.push(paid.saleId);
      for (const i of (await pool.query('SELECT product_id, qty FROM sale_items WHERE sale_id = $1', [paid.saleId])).rows) add(stock, i.product_id, -i.qty);
    };
    void tips;
  }
  if (trade === 'shop') {
    const open = new Map<number, Array<{ id: number; price: number; qty: number }>>();
    own.заказ = async () => {
      const items = products.slice(0, r.int(1, 3)).map((p) => ({ ...p, qty: r.int(1, 4) }));
      open.set((await r.pick(tills).shop.create({ customerName: 'Покупатель', items: items.map((i) => ({ productId: i.id, qty: i.qty })) })).id, items);
    };
    own.оплата = async () => {
      const id = r.pick([...open.keys()]);
      if (!id) return false;
      const method = r.pick(['cash', 'card'] as const);
      await r.pick(tills).shop.pay({ id, method });
      const items = open.get(id)!;
      open.delete(id);
      const due = items.reduce((s, i) => s + i.price * i.qty, 0);
      take(method, due);
      revenue += due;
      for (const i of items) add(stock, i.id, -i.qty);
      checks.push(await saleOf(id, 'shop_orders'));
    };
    own.отмена = async () => {
      const id = r.pick([...open.keys()]);
      if (!id || r.chance(0.5)) return false;
      await t.admin.shop.cancel({ id, reason: 'передумал' });
      open.delete(id);
    };
    // Удалённый чек вернул заказ в ожидание
    const remove = common.удаление;
    common.удаление = async () => {
      const x = await remove();
      for (const o of (await pool.query(`SELECT id, (SELECT json_agg(json_build_object('id', product_id, 'price', price, 'qty', qty)) FROM shop_order_items WHERE order_id = o.id) AS items FROM shop_orders o WHERE business_id = $1 AND status = 'open'`, [t.id])).rows) open.set(o.id, o.items);
      return x;
    };
  }
  if (trade === 'hotel') {
    const day = (n: number) => new Date(Date.now() + 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    const rooms: number[] = [];
    for (let i = 0; i < 5; i++) rooms.push((await t.owner.hotel.rooms.create({ name: `${i + 1}`, nightlyRate: r.pick([150_000, 233_333]), weekendRate: 300_000 })).id);
    const stays = new Map<number, { prepaid: number; goods: Array<{ id: number; price: number; qty: number }>; inside: boolean; /** Оплату отменили: прошлый счёт — новый обязан отличаться только мини-баром */ was?: { bill: number; goods: number } }>();
    const gone: Array<{ id: number; saleId: number; undo: () => void }> = [];
    const worth = (s: { goods: Array<{ price: number; qty: number }> }) => s.goods.reduce((x, g) => x + g.price * g.qty, 0);
    own.заезд = async () => {
      const inside = r.chance(0.7);
      const from = inside ? -r.int(0, 3) : r.int(1, 5);
      const { id } = await r.pick(tills).hotel.stays.create({ roomId: r.pick(rooms), guestName: 'Гость', arrivesOn: day(from), departsOn: day(Math.max(1, from + r.int(1, 4))), checkIn: inside });
      stays.set(id, { prepaid: 0, goods: [], inside });
    };
    own.предоплата = async () => {
      const id = r.pick([...stays.keys()]);
      if (!id) return false;
      const [amount, method] = [r.int(1, 400_000), r.pick(['cash', 'card'] as const)];
      await r.pick(tills).hotel.stays.prepay({ id, amount, method });
      stays.get(id)!.prepaid += amount;
      take(method, amount);
    };
    own['мини-бар'] = async () => {
      const id = r.pick([...stays].filter(([, s]) => s.inside).map(([k]) => k));
      if (!id) return false;
      const [p, qty] = [r.pick(products), r.int(1, 3)];
      await r.pick(tills).hotel.stays.addCharge({ id, productId: p.id, qty });
      stays.get(id)!.goods.push({ ...p, qty });
    };
    own.выезд = async () => {
      const id = r.pick([...stays].filter(([, s]) => s.inside).map(([k]) => k));
      if (!id) return false;
      const s = stays.get(id)!;
      const method = r.pick(['cash', 'card'] as const);
      const who = r.pick(people);
      const x = await r.pick(tills).hotel.stays.checkout({ id, method, loyalty: { customerId: who, redeem: 0 } });
      const bill = Number((await pool.query('SELECT total FROM hotel_stays WHERE id = $1', [id])).rows[0].total);
      assert.equal(x.due - x.refund, bill - s.prepaid);
      take(method, x.due - x.refund);
      add(points, who, x.pointsEarned);
      assert.equal(x.pointsEarned, Math.floor((bill * 5) / 100));
      revenue += bill;
      for (const g of s.goods) add(stock, g.id, -g.qty);
      if (s.was) assert.equal(bill - worth(s), s.was.bill - s.was.goods, `проживание ${id}: после отмены оплаты ночи посчитаны иначе`);
      stays.delete(id);
      const saleId = await saleOf(id, 'hotel_stays');
      checks.push(saleId);
      gone.push({ id, saleId, undo: () => {
        take(method, x.refund - x.due);
        add(points, who, -Math.min(points.get(who)!, x.pointsEarned));
        revenue -= bill;
        for (const g of s.goods) add(stock, g.id, g.qty);
        stays.set(id, { ...s, was: { bill, goods: worth(s) } });
      } });
    };
    own['отменить оплату'] = async () => {
      const g = r.pick(gone);
      if (!g) return false;
      await t.admin.hotel.stays.unpay({ id: g.id, reason: 'ошиблись' });
      gone.splice(gone.indexOf(g), 1);
      checks.splice(checks.indexOf(g.saleId), 1);
      g.undo();
      // Выселили по ошибке — вернуть в номер; уже занят — останется неоплаченным счётом
      if (r.chance(0.4)) await t.admin.hotel.stays.returnToRoom({ id: g.id });
    };
    own['отмена брони'] = async () => {
      const id = r.pick([...stays].filter(([, s]) => !s.inside).map(([k]) => k));
      if (!id) return false;
      const s = stays.get(id)!;
      const prepaid = r.pick(['cash', 'card', 'keep'] as const);
      await t.admin.hotel.stays.cancel({ id, prepaid: s.prepaid ? prepaid : undefined });
      if (s.prepaid && prepaid !== 'keep') take(prepaid, -s.prepaid);
      stays.delete(id);
    };
  }
  if (trade === 'salon') {
    const master = (await t.owner.users.list()).users.find((u) => u.role === 'operator')!.id;
    await pool.query('UPDATE users SET is_master = TRUE, commission_pct = 40 WHERE id = $1', [master]);
    const services: Array<{ id: number; price: number }> = [];
    for (const price of [45_000, 99_999]) services.push({ id: (await t.owner.salon.services.save({ name: `Услуга ${price}`, price, durationMin: 30 })).id, price });
    const plan = (await t.owner.salon.passes.savePlan({ name: '5 визитов', visits: 5, price: 333_333 })).id;
    let open: { id: number; who: number; services: number; goods: number } | null = null;
    /** Оплаченные визиты: как отменить каждый в своей бухгалтерии */
    const paidVisits: Array<{ id: number; undo: () => void }> = [];
    const gifts: Array<{ id: number; left: number }> = [];
    const passes: Array<{ id: number; who: number; left: number }> = [];
    own.визит = async () => {
      if (open) return false;
      const chosen = services.slice(0, r.int(1, 2));
      const who = r.pick(people);
      const v = await t.admin.salon.visits.create({ kind: 'queue', masterId: master, customer: { customerId: who }, serviceIds: chosen.map((s) => s.id) });
      if (v.status !== 'in_service') await t.admin.salon.visits.start({ id: v.id, masterId: master });
      open = { id: v.id, who, services: chosen.reduce((s, x) => s + x.price, 0), goods: 0 };
    };
    own['товар в визит'] = async () => {
      if (!open) return false;
      const [p, qty] = [r.pick(products), r.int(1, 2)];
      await r.pick(tills).sales.create({ items: [{ productId: p.id, qty }], ref: { type: 'visit', id: open.id } });
      open.goods += p.price * qty;
      add(stock, p.id, -qty);
    };
    own.расчёт = async () => {
      if (!open || r.chance(0.4)) return false;
      const v = open;
      const p = howToPay();
      const gross = v.services + v.goods;
      const gift = r.chance(0.4) ? r.pick(gifts.filter((g) => g.left > 0)) : undefined;
      const pass = r.chance(0.4) ? passes.find((x) => x.who === v.who && x.left > 0) : undefined;
      const x = await t.admin.salon.visits.close({ id: v.id, payRest: p.lend ? undefined : p.method, settlement: p.lend ? { payments: [], debt: { customerId: p.who } } : undefined, salonPassId: pass?.id, giftCardId: gift?.id,
        discount: p.percent ? { percent: p.percent, reason: 'гость' } : undefined });
      open = null;
      // Счёт: услуги и товары − скидка = деньги + долг + абонемент + сертификат
      const left = x.total - x.passAmount - x.giftAmount;
      assert.ok(left >= 0 && x.total <= gross && (p.percent > 0 || x.total === gross));
      assert.equal(x.debtAmount, p.lend ? left : 0);
      if (p.lend) add(debt, p.who, left);
      else take(p.method, left);
      if (gift) gift.left -= x.giftAmount;
      if (pass) pass.left -= 1;
      add(points, v.who, x.pointsEarned);
      assert.equal(x.pointsEarned, p.lend ? 0 : Math.floor((left * 5) / 100));
      revenue += x.total;
      paidVisits.push({ id: v.id, undo: () => {
        // Деньги, долг, сертификат, абонемент и баллы — как было до оплаты; погашенное по этому долгу вернулось той же отменой
        revenue -= x.total;
        if (!p.lend) take(p.method, -left);
        if (gift) gift.left += x.giftAmount;
        if (pass) pass.left += 1;
        add(points, v.who, -Math.min(points.get(v.who)!, x.pointsEarned));
        open = v;
      } });
    };
    own['отменить оплату'] = async () => {
      const i = paidVisits.length - 1;
      if (open || i < 0 || r.chance(0.5)) return false;
      const x = paidVisits[i];
      const lent = (await pool.query(`SELECT d.customer_id, d.amount - d.written_off AS n, COALESCE((SELECT json_agg(json_build_object('m', method, 'n', amount)) FROM payments WHERE debt_id = d.id AND voided_at IS NULL), '[]') AS back
        FROM debts d WHERE ref_type = 'visit' AND ref_id = $1 AND voided_at IS NULL`, [x.id])).rows;
      await t.admin.salon.visits.unpay({ id: x.id, reason: 'ошиблись' });
      paidVisits.splice(i, 1);
      x.undo();
      for (const d of lent) {
        add(debt, d.customer_id, -Number(d.n));
        for (const b of d.back as Array<{ m: Method; n: number }>) {
          take(b.m, -Number(b.n));
          add(debt, d.customer_id, Number(b.n));
        }
      }
    };
    own.сертификат = async () => {
      const [amount, method] = [r.int(1_000, 200_000), r.pick(['cash', 'card'] as const)];
      gifts.push({ id: (await r.pick(tills).salon.gifts.sell({ amount, payRest: method })).id, left: amount });
      take(method, amount);
    };
    own['вернуть сертификат'] = async () => {
      const g = r.pick(gifts.filter((x) => x.left > 0));
      if (!g || r.chance(0.5)) return false;
      await t.admin.salon.gifts.cancel({ id: g.id, reason: 'не нужен' });
      cash -= g.left;
      g.left = 0;
    };
    own.абонемент = async () => {
      const [who, method] = [r.pick(people), r.pick(['cash', 'card'] as const)];
      passes.push({ id: (await r.pick(tills).salon.passes.sell({ planId: plan, customer: { customerId: who }, payRest: method })).id, who, left: 5 });
      take(method, 333_333);
    };
    own['вернуть абонемент'] = async () => {
      const x = r.pick(passes.filter((q) => q.left > 0));
      if (!x || r.chance(0.5)) return false;
      await t.admin.salon.passes.cancel({ id: x.id, reason: 'уехал' });
      cash -= Math.round((333_333 * x.left) / 5);
      x.left = 0;
    };
  }

  if (trade === 'school') {
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const now = today.slice(0, 7);
    const teachers = (await t.owner.users.list()).users.filter((u) => u.role === 'operator').map((u) => u.id);
    const course = (await t.owner.school.courses.save({ name: 'Английский', monthlyPrice: 400_000 })).id;
    interface Group { id: number; days: number[]; teacherId: number; percent: number }
    interface Pupil { id: number; group: Group; joined: string; left?: string; price: number; charges: Map<string, { amount: number; lessons: number; manual: boolean }>; paid: number }
    const groups: Group[] = [];
    const pupils: Pupil[] = [];
    const earned = new Map<number, number>();
    const start = shift(today, -200);
    const groupInput = (g: Group) => ({ courseId: course, name: `Группа ${g.id || groups.length + 1}`, teacherId: g.teacherId, days: g.days, startsAt: '10:00', durationMin: 60, payKind: 'percent' as const, payValue: g.percent, startedOn: start });
    /** Занятий с from по to — считаем по календарю заново, а не функцией сервера */
    const lessons = (g: Group, from: string, to: string) => {
      let n = 0;
      for (let d = from; d <= to; d = shift(d, 1)) if (g.days.includes((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7)) n++;
      return n;
    };
    const lastDay = (m: string) => shift(`${shift(`${m}-01`, 32).slice(0, 7)}-01`, -1);
    const monthOf = (p: Pupil, m: string) => {
      const [a, b] = [`${m}-01` < start ? start : `${m}-01`, lastDay(m)];
      const all = lessons(p.group, a, b);
      const mine = lessons(p.group, p.joined > a ? p.joined : a, p.left && p.left < b ? p.left : b);
      return mine === 0 ? null : { lessons: mine, amount: mine === all ? p.price : Math.round((p.price * mine) / all / 100) * 100, manual: false };
    };
    const charge = (p: Pupil, m: string) => {
      const c = monthOf(p, m);
      if (c) p.charges.set(m, c);
      else p.charges.delete(m);
    };
    const balance = (p: Pupil) => p.paid - [...p.charges.values()].reduce((s, c) => s + c.amount, 0);
    // Процент учителю: сумма оплат каждой группы × ставка, как если бы её посчитали на бумаге в конце месяца
    const paidTo = new Map<Group, number>();
    own.группа = async () => {
      if (groups.length >= 3) {
        const g = r.pick(groups);
        const next = { ...g, days: r.pick([[0, 2, 4], [1, 3], [0, 1, 2, 3, 4, 5]]), percent: r.pick([30, 45]), teacherId: r.pick(teachers) };
        next.days = g.days[0] === next.days[0] ? g.days : next.days;
        await t.owner.school.groups.save({ id: g.id, ...groupInput(next), startsAt: `${10 + groups.indexOf(g) * 2}:00` });
        Object.assign(g, next);
        // Кто в этом месяце ещё не застал занятий — мог застать по новому расписанию
        for (const p of pupils) if (p.group === g && !p.charges.has(now) && !p.left) charge(p, now);
        return;
      }
      const g: Group = { id: 0, days: r.pick([[0, 2, 4], [1, 3, 5]]), teacherId: r.pick(teachers), percent: 40 };
      g.id = (await t.owner.school.groups.save({ ...groupInput(g), startsAt: `${10 + groups.length * 2}:00` })).id;
      groups.push(g);
    };
    own.ученик = async () => {
      const g = r.pick(groups);
      if (!g || pupils.length > 12) return false;
      const joined = shift(today, -r.int(0, 100));
      const price = r.pick([400_000, 333_300]);
      const { enrollmentId } = await t.admin.school.enrollments.create({ groupId: g.id, student: { name: `Ученик ${pupils.length}` }, joinedOn: joined, monthlyPrice: price });
      const p: Pupil = { id: enrollmentId, group: g, joined, price, charges: new Map(), paid: 0 };
      for (let m = joined.slice(0, 7); m <= now; m = shift(`${m}-01`, 32).slice(0, 7)) charge(p, m);
      pupils.push(p);
    };
    own.оплата = async () => {
      const p = r.pick(pupils);
      if (!p) return false;
      const [a, b] = [r.int(1, 500_000), r.chance(0.3) ? r.int(1, 100_000) : 0];
      await r.pick(tills).school.enrollments.pay({ id: p.id, payments: [{ method: 'cash', amount: a }, ...(b ? [{ method: 'card' as const, amount: b }] : [])] });
      take('cash', a);
      take('card', b);
      p.paid += a + b;
      paidTo.set(p.group, (paidTo.get(p.group) ?? 0) + a + b);
      revenue += a + b;
    };
    own['вернуть переплату'] = async () => {
      const p = r.pick(pupils.filter((x) => balance(x) > 0));
      if (!p) return false;
      const [amount, method] = [r.int(1, balance(p)), r.pick(['cash', 'card'] as const)];
      await t.admin.school.enrollments.refund({ id: p.id, amount, method });
      take(method, -amount);
      p.paid -= amount;
      paidTo.set(p.group, paidTo.get(p.group)! - amount);
      revenue -= amount;
    };
    own.цена = async () => {
      const p = r.pick(pupils.filter((x) => !x.left));
      if (!p) return false;
      p.price = r.pick([200_000, 450_000, 511_100].filter((x) => x !== p.price));
      await t.admin.school.enrollments.save({ id: p.id, monthlyPrice: p.price });
      if (!p.charges.get(now)?.manual) charge(p, now);
    };
    own['начисление вручную'] = async () => {
      const p = r.pick(pupils.filter((x) => x.charges.size));
      if (!p) return false;
      const m = r.pick([...p.charges.keys()]);
      const card = await t.admin.school.students.card({ id: Number((await pool.query('SELECT customer_id FROM school_enrollments WHERE id = $1', [p.id])).rows[0].customer_id) });
      const row = card.enrollments[0].charges.find((c) => c.month === m)!;
      const amount = r.int(0, 400_000);
      await t.admin.school.enrollments.editCharge({ id: row.id, amount, note: 'болел' });
      p.charges.set(m, { ...p.charges.get(m)!, amount, manual: true });
    };
    own.уход = async () => {
      const p = r.pick(pupils.filter((x) => !x.left));
      if (!p || r.chance(0.5)) return false;
      const days = Math.round((Date.parse(today) - Date.parse(p.joined)) / 86_400_000);
      p.left = shift(p.joined, r.int(0, days));
      await t.admin.school.enrollments.leave({ id: p.id, leftOn: p.left });
      const m = p.left.slice(0, 7);
      for (const [k, c] of p.charges) if (k > m && !c.manual) p.charges.delete(k);
      const old = p.charges.get(m);
      if (!old || old.manual) return;
      if (m === now) return charge(p, m);
      // Прошлый месяц — доля от того, что было начислено тогда; этот — по нынешней цене
      const [caught, whole] = [monthOf(p, m)?.lessons ?? 0, monthOf({ ...p, left: undefined }, m)?.lessons ?? 0];
      if (caught === whole) return;
      if (!caught) p.charges.delete(m);
      else p.charges.set(m, { ...old, amount: Math.round((old.amount * caught) / whole / 100) * 100 });
    };
    check = async (same) => {
      const owe = (await t.owner.school.students.debtors()).reduce((s, d) => s + d.debt, 0);
      for (const p of pupils) {
        const b = (await pool.query(`SELECT COALESCE((SELECT SUM(amount) FROM payments WHERE ref_type = 'school_enrollment' AND ref_id = $1), 0) - COALESCE((SELECT SUM(amount) FROM school_charges WHERE enrollment_id = $1), 0) AS b`, [p.id])).rows[0].b;
        same(`баланс ученика ${p.id} (${p.joined}…${p.left ?? ''}, ${JSON.stringify([...p.charges])})`, Number(b), balance(p));
      }
      same('должны за обучение', owe, pupils.reduce((s, p) => s + Math.max(0, -balance(p)), 0));
      earned.clear();
      for (const [g, n] of paidTo) add(earned, g.teacherId, Math.round((n * g.percent) / 100));
      for (const row of (await t.owner.payroll.list({})).rows) same(`процент учителя ${row.name}`, row.commission, earned.get(row.userId) ?? 0);
    };
  }
  if (trade === 'tournaments') {
    interface Cup { id: number; fee: number; teams: Map<number, boolean>; state: 'open' | 'run' | 'over'; fees: number; prizes: number }
    const cups: Cup[] = [];
    let n = 0;
    const live = () => cups.filter((c) => c.state === 'open');
    own.турнир = async () => {
      if (live().length > 2) return false;
      const fee = r.pick([0, 25_000, 33_333]);
      const x = await t.owner.club.tournaments.save({ name: `Кубок ${++n}`, entryFee: fee, startsAt: new Date(Date.now() + 3_600_000).toISOString() });
      cups.push({ id: x.id, fee, teams: new Map(), state: 'open', fees: 0, prizes: 0 });
    };
    own.участник = async () => {
      const c = r.pick(live());
      if (!c) return false;
      const paid = c.fee > 0 && r.chance(0.6);
      const [method, part] = [r.pick(['cash', 'card'] as const), r.int(1, Math.max(1, c.fee - 1))];
      const x = await r.pick(tills).club.tournaments.saveTeam({ id: c.id, name: `Игрок ${++n}`, ...(paid ? { fee: { settlement: { payments: [{ method: 'cash', amount: part }] }, payRest: method } } : {}) });
      c.teams.set(Math.max(...x.teams.map((q) => q.id)), paid);
      if (!paid) return;
      take('cash', part);
      take(method, c.fee - part);
      c.fees += c.fee;
      revenue += c.fee;
    };
    const collect = async (c: Cup | undefined) => {
      const debtors = c?.fee ? [...c.teams].filter(([, p]) => !p).map(([k]) => k) : [];
      if (!c || !debtors.length) return false;
      for (const team of debtors) {
        const method = r.pick(['cash', 'card'] as const);
        await r.pick(tills).club.tournaments.payFee({ id: c.id, teamId: team, payRest: method });
        c.teams.set(team, true);
        c.fees += c.fee;
        take(method, c.fee);
        revenue += c.fee;
      }
      return true;
    };
    own.взнос = () => collect(r.pick(live().filter((q) => q.fee > 0)));
    own.снять = async () => {
      const c = r.pick(live().filter((q) => q.teams.size));
      if (!c || r.chance(0.5)) return false;
      const [team, paid] = r.pick([...c.teams]);
      const [refund, refundMethod] = [r.chance(0.8), r.pick(['cash', 'card'] as const)];
      await t.admin.club.tournaments.withdraw({ id: c.id, teamId: team, reason: 'не придёт', refund, refundMethod });
      c.teams.delete(team);
      if (!paid || !refund) return;
      c.fees -= c.fee;
      take(refundMethod, -c.fee);
      revenue -= c.fee;
    };
    own.старт = async () => {
      const c = r.pick(live().filter((q) => q.teams.size >= 2));
      if (!c) return false;
      await collect(c);
      await t.admin.club.tournaments.start({ id: c.id });
      c.state = 'run';
    };
    own.матч = async () => {
      const c = r.pick(cups.filter((q) => q.state === 'run'));
      if (!c) return false;
      const m = r.pick((await t.owner.club.tournaments.get({ id: c.id })).matches.filter((q) => q.team1Id && q.team2Id && !q.winnerId));
      if (!m) return false;
      const x = await t.admin.club.tournaments.saveResult({ id: c.id, matchId: m.id, score1: r.int(3, 9), score2: r.int(0, 2) });
      if (x.status === 'finished') c.state = 'over';
    };
    own.приз = async () => {
      const c = r.pick(cups.filter((q) => q.state !== 'open' && q.fees >= 0));
      if (!c) return false;
      const [amount, method] = [r.int(1, 40_000), r.pick(['cash', 'card'] as const)];
      await r.pick(tills).club.tournaments.payPrize({ id: c.id, teamId: r.pick([...c.teams.keys()]), amount, method });
      c.prizes += amount;
      if (method === 'cash') cash -= amount;
    };
    own['отменить турнир'] = async () => {
      const c = r.pick(cups.filter((q) => q.state !== 'over'));
      if (!c || r.chance(0.8)) return false;
      const refundMethod = r.pick(['cash', 'card'] as const);
      await t.admin.club.tournaments.cancel({ id: c.id, reason: 'мало людей', refundMethod });
      take(refundMethod, -c.fees);
      revenue -= c.fees;
      cups.splice(cups.indexOf(c), 1);
    };
    check = async (same) => {
      for (const x of await t.owner.club.tournaments.list()) {
        const c = cups.find((q) => q.id === x.id);
        same(`«${x.name}»: взносы`, x.feesCollected, c?.fees ?? 0);
        if (c) same(`«${x.name}»: призы`, x.prizesPaid, c.prizes);
      }
    };
  }

  const acts = { ...common, ...own };
  const names = [...Object.keys(common), ...Object.keys(own), ...Object.keys(own), ...Object.keys(own)];
  for (let n = 0; n < steps; n++) {
    const name = r.pick(names);
    try {
      if ((await acts[name]()) === false) continue;
      done[name] = (done[name] ?? 0) + 1;
      log.push(`${n} ${name}`);
    } catch (e) {
      const f = e as RpcFailure;
      if (!f.status || f.status >= 500) throw new Error(`${trade}, ${name}: ${f.message}\nSEED=${seed}\n${log.slice(-25).join('\n')}`, { cause: e });
      log.push(`${n} ${name} — отказ ${f.body.error}`);
      done['отказ'] = (done['отказ'] ?? 0) + 1;
    }
    const same = (what: string, got: number, want: number) => assert.equal(got, want, `${trade}, шаг ${n}: ${what} — сервер ${got}, на деле ${want} (разница ${got - want})\nSEED=${seed}\n${log.slice(-25).join('\n')}`);
    const s = (await t.admin.shifts.current()).shift!;
    const head = (await t.owner.reports.summary()) as unknown as { shift: { expectedCash: number; cardIn: number; revenue: number }; debts: { total: number } };
    same('наличные', s.expectedCash, cash);
    same('карта', s.card.totalIn, card);
    same('выручка', s.revenue, revenue);
    same('шапка: наличные', head.shift.expectedCash, cash);
    same('шапка: выручка', head.shift.revenue, revenue);
    if (n % 5 === 4 || n === steps - 1) {
      const rep = (await t.owner.reports.full({})) as unknown as { kpi: { revenue: number }; byHour: Array<{ revenue: number }>; days: Array<{ totalRevenue: number }> };
      same('отчёт', rep.kpi.revenue, revenue);
      same('по часам вместе', rep.byHour.reduce((x, h) => x + h.revenue, 0), revenue);
      same('по дням вместе', rep.days.reduce((x, d) => x + d.totalRevenue, 0), revenue);
    }
    same('шапка: долги', head.debts.total, [...debt.values()].reduce((a, b) => a + b, 0));
    for (const p of people) {
      same(`долг клиента ${p}`, (await t.owner.debts.ledger({ id: p })).remaining, debt.get(p)!);
      same(`баллы клиента ${p}`, (await t.owner.loyalty.customer({ id: p })).balance, points.get(p)!);
    }
    await check(same);
    for (const p of await t.owner.products.list()) same(`остаток «${p.name}»`, p.stockQty, stock.get(p.id)!);
  }
  // Пустая проверка ничего не проверяет: каждое дело отрасли должно было случиться
  if (steps >= 150) for (const name of Object.keys(own)) assert.ok(done[name], `${trade}: «${name}» ни разу не вышло\n${log.slice(-25).join('\n')}`);
  return done;
}
