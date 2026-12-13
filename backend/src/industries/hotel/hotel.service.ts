import { z } from 'zod';
import { earnPoints, linkLoyaltyEntry, redeemPoints } from '../../core/lib/loyalty.js';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import { withTx } from '../../core/lib/db.js';
import { assertForSale, assertSellable, loadForSale, takeStock } from '../../core/products/index.js';
import { audit } from '../../core/lib/audit.js';
import { requireOpenShift } from '../../core/lib/shift.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { settle } from '../../core/lib/settlement.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { checkoutEnd, quoteStay } from './hotel.bill.js';
import { stayBill, writeStayNights } from './hotel.nights.js';
import { guestCheckIn, guestCheckInMany } from './hotel.checkin.js';
import { assertRoomFree, createGroupStay } from './hotel.groups.js';
import { createRoomSchema, createStaySchema, createGroupSchema, checkInGroupSchema, checkoutSchema, prepaySchema, addChargeSchema, cancelStaySchema } from './hotel.schema.js';
import type { AuthUser } from '../../middleware/auth.js';
import { changed } from '../../core/live/index.js';

type RoomStatus = 'free' | 'occupied' | 'dirty' | 'closed';

interface StayRow {
  id: number;
  room_id: number;
  customer_id: number | null;
  guest_name: string;
  phone: string;
  arrives_on: string;
  departs_on: string;
  nightly_rate: number;
  weekend_rate: number | null;
  prepaid: string;
  extras: string;
  status: 'booked' | 'in_house';
  note: string;
  guest: string | null;
  passport: string;
  locked_nights: number;
  locked_amount: string;
  locked_out_nights: number;
  locked_out: string;
}

export async function hotelBoard() {
  const today = todayInBusinessTz();
  const [rooms, stays] = await Promise.all([
    query<{ id: number; name: string; floor: string; beds: number; nightly_rate: number; weekend_rate: number | null; status: RoomStatus; is_active: boolean; sort_order: number }>(
      `SELECT id, name, floor, beds, nightly_rate, weekend_rate, status, is_active, sort_order
       FROM hotel_rooms WHERE is_active ORDER BY sort_order, name`,
    ),
    query<StayRow>(
      `SELECT s.id, s.room_id, s.customer_id, s.guest_name, s.phone, s.arrives_on::text, s.departs_on::text, s.nightly_rate, s.weekend_rate,
              s.prepaid, s.status, s.note, s.passport,
              COALESCE(x.extras, 0)::bigint AS extras,
              COALESCE(c.name, NULLIF(s.guest_name, '')) AS guest,
              COALESCE((SELECT COUNT(*) FROM hotel_stay_nights n WHERE n.stay_id = s.id), 0)::int AS locked_nights,
              COALESCE((SELECT SUM(n.amount) FROM hotel_stay_nights n WHERE n.stay_id = s.id), 0)::bigint AS locked_amount,
              COALESCE((SELECT COUNT(*) FROM hotel_stay_nights n WHERE n.stay_id = s.id AND n.night < CASE WHEN $1::date <= s.arrives_on THEN s.arrives_on + 1 ELSE $1::date END), 0)::int AS locked_out_nights,
              COALESCE((SELECT SUM(n.amount) FROM hotel_stay_nights n WHERE n.stay_id = s.id AND n.night < CASE WHEN $1::date <= s.arrives_on THEN s.arrives_on + 1 ELSE $1::date END), 0)::bigint AS locked_out
       FROM hotel_stays s
       LEFT JOIN customers c ON c.id = s.customer_id
       LEFT JOIN (
         SELECT ch.stay_id, SUM(ch.price * ch.qty) AS extras
         FROM hotel_stay_charges ch
         JOIN hotel_stays st ON st.id = ch.stay_id AND st.status IN ('booked', 'in_house')
         GROUP BY ch.stay_id
       ) x ON x.stay_id = s.id
       WHERE s.status IN ('booked', 'in_house')
       ORDER BY s.arrives_on, s.id`,
      [today],
    ),
  ]);
  const byRoom = new Map<number, typeof stays.rows>();
  for (const s of stays.rows) {
    const list = byRoom.get(s.room_id) ?? [];
    list.push(s);
    byRoom.set(s.room_id, list);
  }
  return ({
    today,
    arrivals: stays.rows.filter((s) => s.arrives_on === today && s.status === 'booked').length,
    inHouse: stays.rows.filter((s) => s.status === 'in_house').length,
    departures: stays.rows.filter((s) => s.departs_on === today && s.status === 'in_house').length,
    rooms: rooms.rows.map((r) => ({
      id: r.id,
      name: r.name,
      floor: r.floor,
      beds: r.beds,
      nightlyRate: r.nightly_rate,
      weekendRate: r.weekend_rate,
      status: r.status,
      stays: (byRoom.get(r.id) ?? []).map((s) => {
        const quote = s.locked_nights > 0
          ? { nights: s.locked_nights, weekendNights: 0, amount: Number(s.locked_amount) }
          : quoteStay(s.arrives_on, s.departs_on, s.nightly_rate, s.weekend_rate);
        const extras = Number(s.extras);
        const prepaid = Number(s.prepaid);
        // Счёт, если гость выезжает сегодня (ранний выезд или задержка) — его показывает окно выезда
        const out = s.locked_nights > 0
          ? { nights: s.locked_out_nights, amount: Number(s.locked_out) }
          : quoteStay(s.arrives_on, checkoutEnd(s.arrives_on, today), s.nightly_rate, s.weekend_rate);
        return {
          id: s.id,
          guestName: s.guest || s.guest_name,
          customerId: s.customer_id ?? null,
          phone: s.phone,
          passport: s.passport,
          arrivesOn: s.arrives_on,
          departsOn: s.departs_on,
          nightlyRate: s.nightly_rate,
          weekendRate: s.weekend_rate,
          status: s.status,
          note: s.note,
          nights: quote.nights,
          weekendNights: quote.weekendNights,
          amount: quote.amount,
          extras,
          prepaid,
          due: Math.max(0, quote.amount + extras - prepaid),
          checkout: {
            nights: out.nights,
            amount: out.amount,
            due: Math.max(0, out.amount + extras - prepaid),
            refund: Math.max(0, prepaid - out.amount - extras),
          },
        };
      }),
    })),
  });
}

export async function createRoom(d: z.infer<typeof createRoomSchema>, userId: number) {
  try {
    const { rows } = await pool.query(
      `INSERT INTO hotel_rooms (name, floor, beds, nightly_rate, weekend_rate) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [d.name, d.floor, d.beds, d.nightlyRate, d.weekendRate || null],
    );
    await audit(pool, userId, 'hotel.room', 'hotel_room', rows[0].id, null, d);
    return ({ id: rows[0].id });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Номер с таким названием уже есть', 'VALIDATION', 'name');
    throw err;
  }
}

export async function createStay(d: z.infer<typeof createStaySchema>, userId: number) {
  const today = todayInBusinessTz();
  if (d.checkIn && d.arrivesOn > today) throw new HttpError(400, 'Заселить можно не раньше дня заезда', 'VALIDATION', 'arrivesOn');
  const id = await withTx(async (client) => {
    const room = await client.query<{ id: number; nightly_rate: number; weekend_rate: number | null; status: string }>(
      'SELECT id, nightly_rate, weekend_rate, status FROM hotel_rooms WHERE id = $1 AND is_active FOR UPDATE',
      [d.roomId],
    );
    const r = room.rows[0];
    if (!r) throw new HttpError(400, 'Номер не найден', 'VALIDATION', 'roomId');
    if (r.status === 'closed') throw new HttpError(409, 'Номер закрыт', 'ROOM_CLOSED', 'roomId');
    if (d.checkIn && r.status === 'occupied') throw new HttpError(409, 'В номере уже живут', 'ROOM_BUSY', 'roomId');
    await assertRoomFree(client, d.roomId, d.arrivesOn, d.departsOn);
    const customerId = d.phone.trim()
      ? await resolveCustomer(client, { phone: d.phone, customerName: d.guestName || 'Гость' }, false)
      : null;
    const status = d.checkIn ? 'in_house' : 'booked';
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO hotel_stays (room_id, customer_id, guest_name, phone, arrives_on, departs_on, nightly_rate, weekend_rate, status, note, passport, created_by, checked_in_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $9 = 'in_house' THEN now() ELSE NULL END) RETURNING id`,
      [d.roomId, customerId, customerId ? '' : d.guestName, d.phone.trim(), d.arrivesOn, d.departsOn, r.nightly_rate, r.weekend_rate, status, d.note, d.passport, userId],
    );
    await writeStayNights(client, rows[0].id, d.arrivesOn, d.departsOn, r.nightly_rate, r.weekend_rate);
    if (d.checkIn) await client.query(`UPDATE hotel_rooms SET status = 'occupied' WHERE id = $1`, [d.roomId]);
    return rows[0].id;
  });
  return ({ id });
}

export async function createGroup(d: z.infer<typeof createGroupSchema>, userId: number) {
  const ids = await createGroupStay({ ...d, userId });
  return ({ ids });
}

export async function checkInGroup(stayIds: z.infer<typeof checkInGroupSchema>['stayIds']) {
  await guestCheckInMany(stayIds);
  return ({ ok: true });
}

export async function checkInOne(id: number) {
  await guestCheckIn(id);
  return ({ ok: true });
}

export async function checkout(id: number, b: z.infer<typeof checkoutSchema>, user: AuthUser) {
  const today = todayInBusinessTz();
  const result = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const stay = await client.query<{
      status: string; room_id: number; arrives_on: string; departs_on: string; nightly_rate: number; weekend_rate: number | null;
      prepaid: string; customer_id: number | null;
    }>(
      `SELECT status, room_id, arrives_on::text, departs_on::text, nightly_rate, weekend_rate, prepaid, customer_id
       FROM hotel_stays WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const s = stay.rows[0];
    if (!s) throw new HttpError(404, 'Проживание не найдено');
    if (s.status !== 'in_house') throw new HttpError(409, 'Сначала заселите гостя', 'NOT_ACTIVE');
    const end = checkoutEnd(s.arrives_on, today);
    const locked = await stayBill(client, { id, arrives_on: s.arrives_on, nightly_rate: s.nightly_rate, weekend_rate: s.weekend_rate }, end);
    const quote = locked ?? quoteStay(s.arrives_on, end, s.nightly_rate, s.weekend_rate);
    const charges = await client.query<{ product_id: number; name: string; price: number; qty: number }>(
      'SELECT product_id, name, price, qty FROM hotel_stay_charges WHERE stay_id = $1 ORDER BY id',
      [id],
    );
    const extras = charges.rows.reduce((sum, i) => sum + i.price * i.qty, 0);
    const folio = quote.amount + extras;
    const prepaid = Number(s.prepaid);
    // Баллы гостя — на то, что осталось оплатить при выезде (предоплату на баллы не меняем)
    let pointsUsed = 0;
    let redeemEntry: number | null = null;
    if (b.loyalty?.redeem) {
      const red = await redeemPoints(client, { customerId: b.loyalty.customerId, points: b.loyalty.redeem, base: Math.max(0, folio - prepaid), reason: `Гостиница #${id}`, ref: {}, userId: user.id });
      pointsUsed = red.points;
      redeemEntry = red.entryId;
    }
    const bill = folio - pointsUsed;
    const due = Math.max(0, bill - prepaid);
    // Уехал раньше: предоплата больше счёта — разницу возвращаем гостю тем же способом, что выбран при выезде
    const refund = Math.max(0, prepaid - bill);
    const sale = await client.query<{ id: number }>(
      `INSERT INTO sales (created_by, payment_method, total, note, shift_id, customer_id, ref_type, ref_id)
       VALUES ($1, NULL, $2, $3, $4, $5, 'hotel_stay', $6) RETURNING id`,
      [user.id, bill, `Гостиница #${id}, ${quote.nights} ноч.${pointsUsed ? `; баллы ${pointsUsed}` : ''}`, shift.id, s.customer_id ?? b.loyalty?.customerId ?? null, id],
    );
    const saleId = sale.rows[0].id;
    if (redeemEntry) await linkLoyaltyEntry(client, redeemEntry, { saleId });
    if (charges.rows.length) {
      const byId = await loadForSale(client, charges.rows.map((i) => i.product_id));
      const need = new Map<number, number>();
      for (const i of charges.rows) need.set(i.product_id, (need.get(i.product_id) ?? 0) + i.qty);
      for (const [pid, qty] of need) assertSellable(byId.get(pid), qty, { atPayment: true });
      for (const i of charges.rows) {
        const p = byId.get(i.product_id)!;
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [saleId, i.product_id, i.name, i.price, i.qty, i.price * i.qty, p.unitCost],
        );
        await takeStock(client, saleId, user.id, p, i.qty);
      }
    }
    const paid = await settle(client, {
      due,
      settlement: due > 0 ? { payments: [{ method: b.method, amount: due }] } : { payments: [] },
      source: 'stay',
      saleId,
      user,
      shiftId: shift.id,
      debtReason: 'Гостиница',
    });
    await client.query('UPDATE sales SET payment_method = $1 WHERE id = $2', [paid.label, saleId]);
    changed('sales');
    // Баллы за всё проживание, оплаченное деньгами: предоплата и доплата при выезде, минус возврат
    const pointsEarned = await earnPoints(client, { customerId: b.loyalty?.customerId ?? s.customer_id, paid: prepaid + paid.paid - refund, reason: `Гостиница #${id}`, ref: { saleId }, userId: user.id });
    if (refund > 0) {
      await client.query(
        `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, sale_id, note)
         VALUES ($1, $2, $3, $4, 'stay', 'refund', $5, $6)`,
        [user.id, shift.id, b.method, -refund, saleId, `Гостиница #${id}: возврат остатка предоплаты`],
      );
    }
    await client.query(
      `UPDATE hotel_stays SET status = 'checked_out', total = $1, sale_id = $2, shift_id = $3, checked_out_at = now(),
              departs_on = GREATEST(arrives_on + 1, $4::date)
       WHERE id = $5`,
      [bill, saleId, shift.id, today, id],
    );
    await client.query(`UPDATE hotel_rooms SET status = 'dirty' WHERE id = $1`, [s.room_id]);
    await audit(client, user.id, 'hotel.checkout', 'hotel_stay', id, null, { nights: quote.nights, folio, prepaid, due, refund, method: b.method, pointsUsed });
    return { due, refund, pointsUsed, pointsEarned };
  });
  return ({ ok: true, ...result });
}

export async function prepay(id: number, b: z.infer<typeof prepaySchema>, user: AuthUser) {
  await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const stay = await client.query<{ status: string; arrives_on: string; departs_on: string; nightly_rate: number; weekend_rate: number | null; prepaid: string }>(
      `SELECT status, arrives_on::text, departs_on::text, nightly_rate, weekend_rate, prepaid FROM hotel_stays WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const s = stay.rows[0];
    if (!s || (s.status !== 'booked' && s.status !== 'in_house')) throw new HttpError(409, 'Предоплату можно принять по открытой брони', 'NOT_ACTIVE');
    const locked = await stayBill(client, { id, arrives_on: s.arrives_on, nightly_rate: s.nightly_rate, weekend_rate: s.weekend_rate }, s.departs_on);
    const quote = locked ?? quoteStay(s.arrives_on, s.departs_on, s.nightly_rate, s.weekend_rate);
    const extras = Number((await client.query<{ n: string }>('SELECT COALESCE(SUM(price * qty), 0)::bigint AS n FROM hotel_stay_charges WHERE stay_id = $1', [id])).rows[0].n);
    const roomLeft = Math.max(0, quote.amount + extras - Number(s.prepaid));
    if (b.amount > roomLeft) throw new HttpError(400, `Предоплата не больше остатка ${roomLeft} сум`, 'VALIDATION', 'amount');
    await settle(client, {
      due: b.amount,
      settlement: { payments: [{ method: b.method, amount: b.amount }] },
      source: 'stay',
      user,
      shiftId: shift.id,
      debtReason: 'Гостиница',
    });
    await client.query('UPDATE hotel_stays SET prepaid = prepaid + $1 WHERE id = $2', [b.amount, id]);
    await audit(client, user.id, 'hotel.prepay', 'hotel_stay', id, null, { amount: b.amount, method: b.method });
  });
  return ({ ok: true });
}

export async function addCharge(id: number, d: z.infer<typeof addChargeSchema>, userId: number) {
  await withTx(async (client) => {
    const stay = await client.query<{ status: string }>('SELECT status FROM hotel_stays WHERE id = $1 FOR UPDATE', [id]);
    if (stay.rows[0]?.status !== 'in_house') throw new HttpError(409, 'Товар записывают гостю, который уже живёт', 'NOT_ACTIVE');
    const prod = await client.query<{ id: number; name: string; price: number; is_active: boolean; by_weight: boolean; track_stock: boolean; stock_qty: number; for_sale: boolean }>(
      'SELECT id, name, price, is_active, by_weight, track_stock, stock_qty, for_sale FROM products WHERE id = $1',
      [d.productId],
    );
    const p = prod.rows[0];
    if (!p || !p.is_active) throw new HttpError(400, 'Товар не найден или скрыт', 'VALIDATION', 'productId');
    assertForSale({ name: p.name, isActive: p.is_active, forSale: p.for_sale });
    if (p.by_weight) throw new HttpError(400, `«${p.name}» продаётся на вес — пробейте его на кассе`, 'VALIDATION', 'productId');
    if (p.track_stock) {
      const held = await client.query<{ n: number }>(
        `SELECT COALESCE(SUM(c.qty), 0)::int AS n FROM hotel_stay_charges c
         JOIN hotel_stays s ON s.id = c.stay_id AND s.status = 'in_house'
         WHERE c.product_id = $1`,
        [p.id],
      );
      const left = p.stock_qty - held.rows[0].n;
      if (left < d.qty) throw new HttpError(409, left <= 0 ? `«${p.name}» закончился` : `«${p.name}»: можно записать ещё ${left}`, 'OUT_OF_STOCK');
    }
    await client.query(
      'INSERT INTO hotel_stay_charges (stay_id, product_id, name, price, qty, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
      [id, p.id, p.name, p.price, d.qty, userId],
    );
  });
  return ({ ok: true });
}

export async function listCharges(id: number) {
  const { rows } = await query<{ id: number; product_id: number; name: string; price: number; qty: number; created_at: Date }>(
    'SELECT id, product_id, name, price, qty, created_at FROM hotel_stay_charges WHERE stay_id = $1 ORDER BY id',
    [id],
  );
  return (rows.map((r) => ({ id: r.id, productId: r.product_id, name: r.name, price: r.price, qty: r.qty, createdAt: r.created_at })));
}

export async function removeCharge(id: number, chargeId: number, userId: number) {
  await withTx(async (client) => {
    const stay = await client.query<{ status: string }>('SELECT status FROM hotel_stays WHERE id = $1 FOR UPDATE', [id]);
    if (stay.rows[0]?.status !== 'in_house') throw new HttpError(409, 'Убрать товар можно, пока гость живёт в номере', 'NOT_ACTIVE');
    const del = await client.query<{ name: string; price: number; qty: number }>(
      'DELETE FROM hotel_stay_charges WHERE id = $1 AND stay_id = $2 RETURNING name, price, qty',
      [chargeId, id],
    );
    if (!del.rows[0]) throw new HttpError(404, 'Запись не найдена');
    await audit(client, userId, 'hotel.charge_remove', 'hotel_stay', id, del.rows[0], null);
  });
  return ({ ok: true });
}

export async function cancelStay(id: number, b: z.infer<typeof cancelStaySchema>, user: AuthUser) {
  await withTx(async (client) => {
    const stay = await client.query<{ status: string; room_id: number; prepaid: string }>(
      'SELECT status, room_id, prepaid FROM hotel_stays WHERE id = $1 FOR UPDATE',
      [id],
    );
    const s = stay.rows[0];
    if (!s) throw new HttpError(404, 'Проживание не найдено');
    if (s.status !== 'booked') throw new HttpError(409, 'Заселённого гостя можно только выселить с оплатой', 'NOT_ACTIVE');
    const prepaid = Number(s.prepaid);
    if (prepaid > 0 && !b.prepaid) {
      throw new HttpError(409, `По брони внесена предоплата ${prepaid} сум: верните её или оставьте клубу`, 'PREPAID', 'prepaid');
    }
    if (prepaid > 0 && b.prepaid !== 'keep') {
      if (!can(user, 'hotel.pay')) throw new HttpError(403, 'Вернуть предоплату может сотрудник с правом приёма оплаты', 'FORBIDDEN');
      const shift = await requireOpenShift(client);
      await client.query(
        `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, note)
         VALUES ($1, $2, $3, $4, 'stay', 'refund', $5)`,
        [user.id, shift.id, b.prepaid, -prepaid, `Гостиница #${id}: возврат предоплаты при отмене`],
      );
      await client.query('UPDATE hotel_stays SET prepaid = 0 WHERE id = $1', [id]);
    }
    await client.query(`UPDATE hotel_stays SET status = 'cancelled' WHERE id = $1`, [id]);
    await audit(client, user.id, 'hotel.cancel', 'hotel_stay', id, null, prepaid > 0 ? { prepaid, decision: b.prepaid } : null);
  });
  return ({ ok: true });
}

export async function markRoomClean(id: number) {
  const room = await pool.query(`UPDATE hotel_rooms SET status = 'free' WHERE id = $1 AND status = 'dirty' RETURNING id`, [id]);
  if (!room.rowCount) throw new HttpError(409, 'Убирать можно только номер после выезда', 'NOT_DIRTY');
  return ({ ok: true });
}
