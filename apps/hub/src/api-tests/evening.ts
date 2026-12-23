import assert from 'node:assert/strict';
import { pool, type RpcFailure } from './kit.js';
import { newBusiness, type Rpc } from './money.kit.js';

/**
 * Случайный вечер клуба (учебник, глава 62): три кассира одновременно продают, возвращают, дают в долг, закрывают столы — а рядом своя
 * бухгалтерия. Она не спрашивает сервер, сколько в кассе: складывает сама то, что кассиры взяли и отдали, и сверяет с тем, что
 * показывают смена, отчёт, шапка, карточка должника, склад и баллы. Разошлось хоть на сум — печатает последние действия и SEED.
 */

export function random(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (a: number, b: number) => a + Math.floor(next() * (b - a + 1));
  return { next, int, chance: (p: number) => next() < p, pick: <T>(list: readonly T[]): T => list[int(0, list.length - 1)] };
}

const ALONE = new Set(['возврат', 'удаление', 'закрыть стол', 'отмена стола', 'вернули долг', 'списание', 'исправить долг', 'отменить оплату долга', 'удалить расход', 'вернуть абонемент']);

interface Sale { id: number; gone: boolean; at: number }
type Method = 'cash' | 'card';

export async function evening(seed: number, batches: number): Promise<{ done: Record<string, number>; refused: Record<string, number> }> {
  const r = random(seed);
  const t = await newBusiness(['bar', 'shifts', 'debts', 'stations', 'expenses']);
  await t.owner.settings.saveBusiness({ name: 'Вечер', phone: '', address: '', openTime: '10:00', closeTime: '02:00', creditLimitNormal: 1_000_000_000, creditLimitReliable: 1_000_000_000 });
  await t.owner.loyalty.saveSettings({ on: true, earnPct: 7, maxRedeemPct: 40 });
  const tills: Rpc[] = [t.a, t.b, t.admin];
  if (seed % 2 === 0) {
    await t.owner.settings.ownerWorks({ on: true });
    tills.push(t.owner);
  }
  const products: Array<{ id: number; price: number }> = [];
  const stock = new Map<number, number>();
  for (const price of [3_333, 10_000, 17_750, 999]) {
    const { id } = await t.owner.products.save({ name: `Товар ${price}`, price, category: 'Бар', costPrice: Math.floor(price / 2), stockQty: 400, trackStock: true });
    products.push({ id, price });
    stock.set(id, 400);
  }
  const stations: number[] = [];
  for (let i = 0; i < 5; i++) stations.push((await t.owner.club.stations.save({ name: `Стол ${i + 1}`, zone: '', hourlyRate: r.pick([30_000, 47_500, 60_000]) })).id);
  const people: number[] = [];
  for (let i = 0; i < 5; i++) people.push((await t.a.customers.create({ name: `Клиент ${i}`, phone: `+99897${String(1_000_000 + (seed % 9_000) * 1000 + t.id * 10 + i).slice(-7)}`, consent: true })).id);
  const plan = await t.owner.club.memberships.savePlan({ name: 'Часы', minutes: 300, price: 200_000 });

  /* ---------- Своя бухгалтерия ---------- */
  let start = 100_000;
  let cash = 0;
  let card = 0;
  let revenue = 0;
  let expenses = 0;
  let dayRevenue = 0;
  let dayExpenses = 0;
  const debt = new Map(people.map((p) => [p, 0]));
  const points = new Map(people.map((p) => [p, 0]));
  const sales: Sale[] = [];
  const live = new Map<number, { paid: number }>();
  /** Закрытые столы: как отменить каждый в своей бухгалтерии */
  const closedTables: Array<{ id: number; due: number; debtsBefore: Map<number, { who: number; n: number }>; undo: () => void }> = [];
  /** Стол вернули к оплате: без новых товаров и скидки счёт обязан выйти тем же */
  const reopened = new Map<number, number>();
  /** Журнал долга на момент закрытия: уменьшенное им самим — после этой записи */
  const ledgerAt = new Map<number, number>();
  const spent: number[] = [];
  const members: Array<{ id: number; customer: number }> = [];
  const log: string[] = [];
  const done: Record<string, number> = {};
  const refused: Record<string, number> = {};
  const add = (m: Map<number, number>, k: number, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const take = (m: Method, n: number) => (m === 'cash' ? (cash += n) : (card += n));

  await t.a.shifts.open({ cashStart: start });

  /** Как платят: деньгами, вперемешку, часть в долг */
  const split = (due: number, who: number) => {
    const payments: Array<{ method: Method; amount: number }> = [];
    let left = due;
    for (const m of r.chance(0.5) ? (['cash', 'card'] as const) : (['card', 'cash'] as const)) {
      const part = r.chance(0.6) ? left : r.int(0, left);
      if (part > 0) payments.push({ method: m, amount: part });
      left -= part;
    }
    return { settlement: { payments, ...(left > 0 ? { debt: { customerId: who } } : {}) }, lent: left };
  };
  const paidIn = (s: ReturnType<typeof split>, who: number) => {
    for (const p of s.settlement.payments) take(p.method, p.amount);
    add(debt, who, s.lent);
  };

  const acts: Record<string, () => (() => Promise<void>) | null> = {
    продажа: () => {
      const items = [...new Map(Array.from({ length: r.int(1, 3) }, () => r.pick(products)).map((p) => [p.id, p])).values()].map((p) => ({ p, qty: r.int(1, 4) }));
      const gross = items.reduce((s, i) => s + i.p.price * i.qty, 0);
      const who = r.pick(people);
      const redeem = r.chance(0.3) ? Math.min(points.get(who)!, r.int(0, Math.floor(gross * 0.4))) : 0;
      const s = split(gross - redeem, who);
      const by = r.pick(tills);
      return async () => {
        const x = await by.sales.create({ items: items.map((i) => ({ productId: i.p.id, qty: i.qty })), settlement: s.settlement, loyalty: { customerId: who, redeem } });
        assert.equal(x.total, gross - redeem);
        paidIn(s, who);
        revenue += gross - redeem;
        for (const i of items) add(stock, i.p.id, -i.qty);
        const money = gross - redeem - s.lent;
        assert.equal(x.pointsEarned, Math.floor((money * 7) / 100));
        add(points, who, x.pointsEarned - redeem);
        sales.push({ id: x.id, gone: false, at: log.length });
      };
    },
    возврат: () => {
      const s = r.pick(sales);
      if (!s || s.gone) return null;
      const by = r.pick(tills);
      const method = r.pick(['cash', 'card'] as const);
      const [a, b] = [r.next(), r.next()];
      return async () => {
        const info = await by.sales.returnInfo({ id: s.id });
        const free = info.items.filter((i) => i.qty > i.returnedQty);
        if (!free.length || info.blocker) return;
        const items = free.slice(0, 1 + Math.floor(a * free.length)).map((i) => ({ i, qty: 1 + Math.floor(b * (i.qty - i.returnedQty)) }));
        const before = new Map((await pool.query('SELECT customer_id, points FROM loyalty_accounts WHERE business_id = $1', [t.id])).rows.map((x) => [x.customer_id as number, Number(x.points)]));
        const x = await by.sales.createReturn({ id: s.id, items: items.map(({ i, qty }) => ({ saleItemId: i.id, qty, restock: true })), method, reason: 'не подошло' });
        assert.ok(x.money >= 0 && x.money <= x.total);
        take(method, -x.money);
        revenue -= x.total;
        for (const { i, qty } of items) add(stock, i.productId, qty);
        returned.push({ saleId: s.id, before });
      };
    },
    удаление: () => {
      const s = r.pick(sales);
      if (!s || s.gone) return null;
      return async () => {
        const row = (await pool.query(`SELECT s.total, s.payment_method, (SELECT json_agg(json_build_object('id', product_id, 'qty', qty)) FROM sale_items WHERE sale_id = s.id) AS items,
            (SELECT COALESCE(SUM(amount) FILTER (WHERE method = 'cash'), 0) FROM payments WHERE sale_id = s.id AND voided_at IS NULL) AS cash,
            (SELECT COALESCE(SUM(amount) FILTER (WHERE method = 'card'), 0) FROM payments WHERE sale_id = s.id AND voided_at IS NULL) AS card,
            (SELECT json_agg(json_build_object('who', customer_id, 'n', amount - written_off)) FROM debts WHERE sale_id = s.id AND voided_at IS NULL) AS debts
          FROM sales s WHERE id = $1`, [s.id])).rows[0];
        await t.admin.sales.remove({ id: s.id, reason: 'ошибка' });
        s.gone = true;
        cash -= Number(row.cash);
        card -= Number(row.card);
        revenue -= Number(row.total);
        for (const i of row.items) add(stock, i.id, i.qty);
        for (const d of row.debts ?? []) add(debt, d.who, -Number(d.n));
        returned.push({ saleId: s.id, before: new Map() });
      };
    },
    старт: () => {
      const stationId = r.pick(stations);
      const who = r.pick(people);
      const by = r.pick(tills);
      const minutes = r.pick([0, 30, 60, 90]);
      const kind = r.int(0, 3);
      const seedPay = r.next();
      return async () => {
        const rate = (await by.club.stations.list()).find((x) => x.id === stationId)!.hourlyRate;
        const cost = minutes ? (await by.club.sessions.quote({ stationId, mode: 'time', minutes })).fixedAmount! : 0;
        void rate;
        const parts = kind === 1 ? { payments: [{ method: 'cash' as const, amount: cost }] } : kind === 2 ? { payments: [], debt: { customerId: who } } : kind === 3 ? { payments: [{ method: 'card' as const, amount: Math.max(1, Math.floor(cost * seedPay)) }], debt: { customerId: who } } : null;
        const x = await by.club.sessions.start({ stationId, mode: minutes ? 'time' : 'unlimited', minutes: minutes || undefined, customerId: r.chance(0.5) ? who : undefined, prepay: cost > 0 && parts ? parts : undefined });
        if (cost > 0 && parts) {
          const money = parts.payments.reduce((s, p) => s + p.amount, 0);
          for (const p of parts.payments) take(p.method, p.amount);
          if ('debt' in parts) add(debt, who, cost - money);
        }
        live.set(x.id, { paid: 0 });
      };
    },
    'бар на стол': () => {
      const id = r.pick([...live.keys()]);
      if (!id) return null;
      const p = r.pick(products);
      const qty = r.int(1, 3);
      const by = r.pick(tills);
      return async () => {
        const x = await by.sales.create({ items: [{ productId: p.id, qty }], ref: { type: 'session', id } });
        assert.equal(x.total, p.price * qty);
        add(stock, p.id, -qty);
        reopened.delete(id);
      };
    },
    продление: () => {
      const id = r.pick([...live.keys()]);
      if (!id) return null;
      const [by, minutes, undo] = [r.pick(tills), r.pick([15, 30, 45]), r.chance(0.3)];
      return async () => {
        reopened.delete(id);
        await (undo ? by.club.sessions.unextend({ id }) : by.club.sessions.extend({ id, minutes }));
      };
    },
    пересадка: () => {
      const id = r.pick([...live.keys()]);
      if (!id) return null;
      const [by, stationId] = [r.pick(tills), r.pick(stations)];
      return async () => void (await by.club.sessions.move({ id, stationId }));
    },
    'закрыть стол': () => {
      const id = r.pick([...live.keys()]);
      if (!id) return null;
      const by = r.pick(tills);
      const rest = r.pick(['cash', 'card'] as const);
      const [percent, lend, early, member, refundMethod] = [r.chance(0.35) ? r.pick([5, 33, 50, 100]) : 0, r.chance(0.25), r.chance(0.3), r.chance(0.25) ? r.pick(members) : undefined, r.pick(['cash', 'card'] as const)];
      const who = r.pick(people);
      return async () => {
        const got = await pool.query(`SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL`, [id]);
        const lentBefore = await pool.query(`SELECT customer_id, COALESCE(SUM(amount - written_off), 0) AS n FROM debts WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL GROUP BY 1`, [id]);
        void got;
        const debtsBefore = new Map((await pool.query(`SELECT id, customer_id, amount FROM debts WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL`, [id])).rows.map((d) => [d.id as number, { who: d.customer_id as number, n: Number(d.amount) }]));
        const mark = Number((await pool.query('SELECT COALESCE(MAX(id), 0) AS n FROM debt_ledger')).rows[0].n);
        const x = await by.club.sessions.close({
          id, early, membershipId: member?.id, longConfirmed: true, refundMethod,
          ...(lend ? { settlement: { payments: [], debt: { customerId: who } } } : { payRest: rest }),
          discount: percent ? { percent, reason: 'постоянный' } : undefined,
        });
        live.delete(id);
        ledgerAt.set(id, mark);
        take(rest, lend ? 0 : x.paidNow);
        take(refundMethod, -x.refund);
        // Долг по сессии: сколько стало после закрытия, столько и записано — остальное сверит журнал должника
        const lentAfter = await pool.query(`SELECT customer_id, COALESCE(SUM(amount - written_off), 0) AS n FROM debts WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL GROUP BY 1`, [id]);
        for (const d of lentBefore.rows) add(debt, d.customer_id, -Number(d.n));
        for (const d of lentAfter.rows) add(debt, d.customer_id, Number(d.n));
        revenue += x.totalAmount;
        const earner = (await pool.query(`SELECT customer_id FROM loyalty_entries WHERE session_id = $1 AND kind = 'earn' ORDER BY id DESC LIMIT 1`, [id])).rows[0];
        const gross = x.totalAmount + x.discount;
        if (reopened.has(id) && !early) assert.equal(gross, reopened.get(id), `стол ${id} после отмены оплаты: счёт другой`);
        reopened.delete(id);
        closedTables.push({ id, due: early ? 0 : gross, debtsBefore, undo: () => {
          take(rest, lend ? 0 : -x.paidNow);
          take(refundMethod, x.refund);
          revenue -= x.totalAmount;
          if (x.pointsEarned) add(points, earner.customer_id, -Math.min(points.get(earner.customer_id)!, x.pointsEarned));
        } });
        if (x.pointsEarned) add(points, earner.customer_id, x.pointsEarned);
        // Счёт стола складывается: оплачено − возвращено + в долг + абонементом = к оплате
        const sum = await pool.query(`SELECT total_due, debt_amount, membership_amount, (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL) AS paid FROM sessions WHERE id = $1`, [id]);
        const c = sum.rows[0];
        assert.equal(Number(c.paid) + Number(c.debt_amount) + Number(c.membership_amount), Number(c.total_due), `счёт стола ${id}: ${JSON.stringify(c)}`);
      };
    },
    'отменить оплату стола': () => {
      const c = r.pick(closedTables);
      if (!c) return null;
      return async () => {
        // Долги, записанные при закрытии, и всё, что по ним успели вернуть
        const lent = (await pool.query(`SELECT d.id, d.customer_id, d.amount - d.written_off AS n, COALESCE((SELECT json_agg(json_build_object('m', method, 'n', amount)) FROM payments WHERE debt_id = d.id AND voided_at IS NULL), '[]') AS back
          FROM debts d WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL`, [c.id])).rows.filter((d) => !c.debtsBefore.has(d.id));
        const cuts = (await pool.query(`SELECT l.debt_id, SUM(-l.amount) AS n FROM debt_ledger l WHERE l.debt_id = ANY($1::int[]) AND l.reason LIKE 'Пересчёт сессии%' AND l.id > $2 GROUP BY 1`, [[...c.debtsBefore.keys()], ledgerAt.get(c.id) ?? 0])).rows;
        await t.admin.club.sessions.unpay({ id: c.id, reason: 'ошиблись' });
        closedTables.splice(closedTables.indexOf(c), 1);
        c.undo();
        for (const d of lent) {
          const paid = (d.back as Array<{ m: Method; n: number }>).reduce((s, b) => s + Number(b.n), 0);
          add(debt, d.customer_id, paid - Number(d.n));
          for (const b of d.back as Array<{ m: Method; n: number }>) take(b.m, -Number(b.n));
        }
        for (const x of cuts) add(debt, c.debtsBefore.get(x.debt_id)!.who, Number(x.n));
        live.set(c.id, { paid: 0 });
        if (c.due) reopened.set(c.id, c.due);
      };
    },
    'отмена стола': () => {
      const id = r.pick([...live.keys()]);
      if (!id) return null;
      return async () => {
        const back = (await pool.query(
          `SELECT p.method, SUM(p.amount) AS n FROM payments p LEFT JOIN debts d ON d.id = p.debt_id
           WHERE p.voided_at IS NULL AND ((p.ref_type = 'session' AND p.ref_id = $1) OR (d.ref_type = 'session' AND d.ref_id = $1 AND d.voided_at IS NULL)) GROUP BY 1`, [id])).rows;
        const lent = (await pool.query(`SELECT d.customer_id, SUM(d.amount - d.written_off - COALESCE((SELECT SUM(amount) FROM payments WHERE debt_id = d.id AND voided_at IS NULL), 0)) AS n
           FROM debts d WHERE d.ref_type = 'session' AND d.ref_id = $1 AND d.voided_at IS NULL GROUP BY 1`, [id])).rows;
        await t.admin.club.sessions.cancel({ id, reason: 'ошибка' });
        live.delete(id);
        for (const b of back) take(b.method, -Number(b.n));
        for (const d of lent) add(debt, d.customer_id, -Number(d.n));
      };
    },
    'дать в долг': () => {
      const [who, amount, by] = [r.pick(people), r.int(1, 90_000), r.pick(tills)];
      return async () => {
        await by.debts.create({ customerId: who, amount, reason: 'в долг' });
        add(debt, who, amount);
      };
    },
    'вернули долг': () => {
      const who = r.pick(people);
      if (debt.get(who)! <= 0) return null;
      const [amount, method, by] = [r.chance(0.4) ? debt.get(who)! : r.int(1, debt.get(who)!), r.pick(['cash', 'card'] as const), r.pick(tills)];
      return async () => {
        await by.debts.pay({ id: who, amount, method });
        add(debt, who, -amount);
        take(method, amount);
      };
    },
    списание: () => {
      const who = r.pick(people);
      if (debt.get(who)! <= 0 || !r.chance(0.4)) return null;
      const amount = r.int(1, debt.get(who)!);
      return async () => {
        const x = await t.admin.debts.writeOff({ id: who, amount, reason: 'не вернёт' });
        add(debt, who, -x.writtenOff);
      };
    },
    'исправить долг': () => {
      const who = r.pick(people);
      const cut = r.int(1, 30_000);
      return async () => {
        const d = (await pool.query(`SELECT id FROM debts WHERE customer_id = $1 AND voided_at IS NULL ORDER BY id DESC LIMIT 1`, [who])).rows[0];
        if (!d) return;
        await t.admin.debts.correct({ id: d.id, amount: cut, reason: 'ошибка' });
        add(debt, who, -cut);
      };
    },
    'отменить оплату долга': () => {
      const who = r.pick(people);
      return async () => {
        const p = (await pool.query(`SELECT p.id, p.amount, p.method FROM payments p JOIN debts d ON d.id = p.debt_id WHERE d.customer_id = $1 AND d.voided_at IS NULL AND p.voided_at IS NULL ORDER BY p.id DESC LIMIT 1`, [who])).rows[0];
        if (!p) return;
        await t.admin.debts.voidPayment({ id: p.id, reason: 'ошибка' });
        add(debt, who, Number(p.amount));
        take(p.method, -Number(p.amount));
      };
    },
    расход: () => {
      const [amount, method, by] = [r.int(1, 40_000), r.pick(['cash', 'card'] as const), r.pick(tills)];
      return async () => {
        spent.push((await by.expenses.create({ amount, category: 'other', paymentMethod: method, comment: '' })).id);
        expenses += amount;
        if (method === 'cash') cash -= amount;
      };
    },
    'удалить расход': () => {
      const id = r.pick(spent);
      if (!id) return null;
      return async () => {
        const e = (await pool.query('SELECT amount, payment_method FROM expenses WHERE id = $1', [id])).rows[0];
        await t.admin.expenses.remove({ id });
        expenses -= Number(e.amount);
        if (e.payment_method === 'cash') cash += Number(e.amount);
      };
    },
    инкассация: () => {
      const [kind, amount, by] = [r.pick(['withdrawal', 'deposit'] as const), r.int(1, 50_000), r.pick(tills)];
      return async () => {
        await by.shifts.cashMovement({ kind, amount });
        cash += kind === 'deposit' ? amount : -amount;
      };
    },
    приход: () => {
      const [p, qty, kind] = [r.pick(products), r.int(1, 30), r.pick(['in', 'writeoff'] as const)];
      return async () => {
        await t.admin.products.moveStock({ id: p.id, kind, qty, comment: 'проверка' });
        add(stock, p.id, kind === 'in' ? qty : -qty);
      };
    },
    абонемент: () => {
      const [who, by, method] = [r.pick(people), r.pick(tills), r.pick(['cash', 'card'] as const)];
      return async () => {
        const m = await by.club.memberships.sell({ planId: plan.id, customer: { customerId: who }, payRest: method });
        members.push({ id: m.id, customer: who });
        take(method, 200_000);
      };
    },
    'вернуть абонемент': () => {
      const m = r.pick(members);
      if (!m) return null;
      return async () => {
        const left = Number((await pool.query('SELECT minutes_left FROM customer_memberships WHERE id = $1', [m.id])).rows[0].minutes_left);
        const x = await t.admin.club.memberships.cancel({ id: m.id, reason: 'уехал' });
        assert.ok(x.refundAmount <= 200_000 && x.refundAmount >= 0 && left >= 0);
        cash -= x.refundAmount;
      };
    },
  };
  const returned: Array<{ saleId: number; before: Map<number, number> }> = [];
  const names = Object.keys(acts);

  const check = async (when: string) => {
    const s = (await t.admin.shifts.current()).shift!;
    const head = (await t.owner.reports.summary()) as unknown as { shift: { expectedCash: number; cardIn: number; revenue: number }; debts: { total: number } };
    const rep = (await t.owner.reports.full({})) as unknown as { kpi: { revenue: number }; directions: { expenses: number }; byHour: Array<{ revenue: number }>; days: Array<{ totalRevenue: number }> };
    const same = (what: string, got: number, want: number) => assert.equal(got, want, `${when}: ${what} — сервер ${got}, на деле ${want} (разница ${got - want})\nSEED=${seed}\n${log.slice(-40).join('\n')}`);
    // Баллы за возвраты и отмены сервер делит сам — берём с него только их, остальное посчитано здесь
    for (const { saleId } of returned.splice(0)) {
      const { rows } = await pool.query(`SELECT customer_id, delta FROM loyalty_entries WHERE sale_id = $1 AND kind = 'adjust' AND id > $2 ORDER BY id`, [saleId, seenPoints.get(saleId) ?? 0]);
      for (const e of rows) add(points, e.customer_id, Number(e.delta));
      const last = (await pool.query('SELECT COALESCE(MAX(id), 0) AS id FROM loyalty_entries WHERE sale_id = $1', [saleId])).rows[0].id;
      seenPoints.set(saleId, Number(last));
    }
    same('наличные в кассе', s.expectedCash, start + cash);
    same('по карте', s.card.totalIn, card);
    same('выручка смены', s.revenue, revenue);
    same('шапка: наличные', head.shift.expectedCash, start + cash);
    same('шапка: карта', head.shift.cardIn, card);
    same('шапка: выручка', head.shift.revenue, revenue);
    same('отчёт за день: выручка', rep.kpi.revenue, dayRevenue + revenue);
    same('отчёт за день: расходы', rep.directions.expenses, dayExpenses + expenses);
    same('по часам вместе', rep.byHour.reduce((x, h) => x + h.revenue, 0), rep.kpi.revenue);
    same('по дням вместе', rep.days.reduce((x, d) => x + d.totalRevenue, 0), rep.kpi.revenue);
    let all = 0;
    for (const p of people) {
      const l = await t.owner.debts.ledger({ id: p });
      same(`долг клиента ${p}`, l.remaining, debt.get(p)!);
      same(`журнал долга ${p}`, l.events.at(-1)?.balance ?? 0, debt.get(p)!);
      all += debt.get(p)!;
      same(`баллы клиента ${p}`, (await t.owner.loyalty.customer({ id: p })).balance, points.get(p)!);
    }
    same('шапка: долги', head.debts.total, all);
    for (const p of await t.owner.products.list()) same(`остаток «${p.name}»`, p.stockQty, stock.get(p.id)!);
  };
  const seenPoints = new Map<number, number>();

  for (let n = 0; n < batches; n++) {
    const work: Array<[string, () => Promise<void>]> = [];
    for (let i = r.int(3, 9); i > 0; i--) {
      const name = r.pick(names);
      const act = acts[name]();
      if (act) work.push([name, act]);
    }
    // Эти действия бухгалтерия считает по строкам «до» — друг за другом; остальные идут одновременно с ними
    let queue: Promise<unknown> = Promise.resolve();
    const res = await Promise.allSettled(work.map(([name, act]) => {
      if (!ALONE.has(name)) return act();
      const mine = queue.then(act);
      queue = mine.catch(() => {});
      return mine;
    }));
    for (const [i, x] of res.entries()) {
      const name = work[i][0];
      if (x.status === 'fulfilled') {
        done[name] = (done[name] ?? 0) + 1;
        log.push(`${n} ${name}`);
        continue;
      }
      const e = x.reason as RpcFailure;
      if (!e.status || e.status >= 500) throw new Error(`${name}: ${e.message}\nSEED=${seed}\n${log.slice(-30).join('\n')}`, { cause: e });
      const why = `${name}: ${e.body.code ?? e.body.error}`;
      refused[why] = (refused[why] ?? 0) + 1;
      log.push(`${n} ${name} — отказ ${e.body.error}`);
    }
    // Время идёт: столы наиграли ещё
    // Время идёт у всех, а на паузе — стоит: пауза сдвигается вместе с началом
    await pool.query(`UPDATE sessions SET started_at = started_at - make_interval(mins => $2), paused_at = paused_at - make_interval(mins => $2) WHERE business_id = $1 AND status = 'active'`, [t.id, r.int(0, 25)]);
    await check(`шаг ${n}`);
    if (n % 25 === 24) {
      // Пересменка: столы закрыть, смену сдать, открыть новую
      for (const id of [...live.keys()]) {
        const x = await t.a.club.sessions.close({ id, payRest: 'cash', longConfirmed: true });
        live.delete(id);
        cash += x.paidNow - x.refund;
        revenue += x.totalAmount;
        if (x.pointsEarned) add(points, (await pool.query(`SELECT customer_id FROM loyalty_entries WHERE session_id = $1 AND kind = 'earn'`, [id])).rows[0].customer_id, x.pointsEarned);
      }
      await check(`пересменка ${n}`);
      const barCount = (await t.owner.products.list()).map((p) => ({ productId: p.id, actual: p.stockQty }));
      const closed = await t.a.shifts.close({ cashActual: Math.max(0, start + cash), barCount });
      assert.equal(closed.expectedCash, start + cash);
      dayRevenue += revenue;
      dayExpenses += expenses;
      [cash, card, revenue, expenses, start] = [0, 0, 0, 0, r.int(0, 300_000)];
      spent.length = 0;
      await t.b.shifts.open({ cashStart: start });
    }
  }
  return { done, refused };
}
