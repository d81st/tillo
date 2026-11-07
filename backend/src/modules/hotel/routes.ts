import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { requireModule } from '../../lib/modules.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { resolveCustomer } from '../../lib/customers.js';
import { settle } from '../../lib/settlement.js';
import { todayInClubTz } from '../../lib/clock.js';
import { checkoutEnd, quoteStay } from './bill.js';
import { guestCheckIn, guestCheckInMany } from './checkin.js';
import { assertRoomFree, createGroupStay } from './groups.js';

/**
 * Гостиница: номера и ночи. Гость — общий клиент, оплата — общая касса.
 * Ночь считается от даты заезда до даты выезда. Ранний выезд и задержка считаются по сегодняшней дате клуба.
 */
export const hotelRouter = Router();
hotelRouter.use(authRequired, requireModule('hotel'));

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');

type RoomStatus = 'free' | 'occupied' | 'dirty' | 'closed';
interface StayRow {
  id: number;
  room_id: number;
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
}

hotelRouter.get(
  '/board',
  requirePerm('hotel.manage', 'hotel.pay', 'reports.view'),
  asyncHandler(async (_req, res) => {
    const today = todayInClubTz();
    const [rooms, stays] = await Promise.all([
      query<{ id: number; name: string; floor: string; beds: number; nightly_rate: number; weekend_rate: number | null; status: RoomStatus; is_active: boolean; sort_order: number }>(
        `SELECT id, name, floor, beds, nightly_rate, weekend_rate, status, is_active, sort_order
         FROM hotel_rooms WHERE is_active ORDER BY sort_order, name`,
      ),
      query<StayRow>(
        `SELECT s.id, s.room_id, s.guest_name, s.phone, s.arrives_on::text, s.departs_on::text, s.nightly_rate, s.weekend_rate,
                s.prepaid, s.status, s.note,
                COALESCE(x.extras, 0)::bigint AS extras,
                COALESCE(c.name, NULLIF(s.guest_name, '')) AS guest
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
      ),
    ]);
    const byRoom = new Map<number, typeof stays.rows>();
    for (const s of stays.rows) {
      const list = byRoom.get(s.room_id) ?? [];
      list.push(s);
      byRoom.set(s.room_id, list);
    }
    res.json({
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
          const quote = quoteStay(s.arrives_on, s.departs_on, s.nightly_rate, s.weekend_rate);
          const extras = Number(s.extras);
          const prepaid = Number(s.prepaid);
          // Счёт, если гость выезжает сегодня (ранний выезд или задержка) — его показывает окно выезда
          const out = quoteStay(s.arrives_on, checkoutEnd(s.arrives_on, today), s.nightly_rate, s.weekend_rate);
          return {
            id: s.id,
            guestName: s.guest || s.guest_name,
            phone: s.phone,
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
  }),
);

hotelRouter.post(
  '/rooms',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      z.object({
        name: z.string().trim().min(1, 'Укажите номер').max(40),
        floor: z.string().trim().max(20).optional().default(''),
        beds: z.number().int().min(1).max(12).optional().default(1),
        nightlyRate: z.number().int().min(0, 'Цена ночи не может быть отрицательной'),
        weekendRate: z.number().int().min(0).nullable().optional().default(null),
      }),
      req.body,
    );
    try {
      const { rows } = await pool.query(
        `INSERT INTO hotel_rooms (name, floor, beds, nightly_rate, weekend_rate) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [d.name, d.floor, d.beds, d.nightlyRate, d.weekendRate || null],
      );
      await audit(pool, req.user!.id, 'hotel.room', 'hotel_room', rows[0].id, null, d);
      res.status(201).json({ id: rows[0].id });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Номер с таким названием уже есть', 'VALIDATION', 'name');
      throw err;
    }
  }),
);

hotelRouter.post(
  '/stays',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      z.object({
        roomId: z.number().int(),
        guestName: z.string().trim().max(80).optional().default(''),
        phone: z.string().max(30).optional().default(''),
        arrivesOn: day,
        departsOn: day,
        checkIn: z.boolean().optional().default(false),
        note: z.string().trim().max(300).optional().default(''),
      }),
      req.body,
    );
    if (d.departsOn <= d.arrivesOn) throw new HttpError(400, 'Дата выезда позже даты заезда', 'VALIDATION', 'departsOn');
    const today = todayInClubTz();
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
        `INSERT INTO hotel_stays (room_id, customer_id, guest_name, phone, arrives_on, departs_on, nightly_rate, weekend_rate, status, note, created_by, checked_in_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CASE WHEN $9 = 'in_house' THEN now() ELSE NULL END) RETURNING id`,
        [d.roomId, customerId, customerId ? '' : d.guestName, d.phone.trim(), d.arrivesOn, d.departsOn, r.nightly_rate, r.weekend_rate, status, d.note, req.user!.id],
      );
      if (d.checkIn) await client.query(`UPDATE hotel_rooms SET status = 'occupied' WHERE id = $1`, [d.roomId]);
      return rows[0].id;
    });
    res.status(201).json({ id });
  }),
);

hotelRouter.post(
  '/groups',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(
      z.object({
        roomIds: z.array(z.number().int()).min(2).max(20),
        guestName: z.string().trim().max(80).optional().default(''),
        phone: z.string().max(30).optional().default(''),
        arrivesOn: day,
        departsOn: day,
        checkIn: z.boolean().optional().default(false),
      }),
      req.body,
    );
    const ids = await createGroupStay({ ...d, userId: req.user!.id });
    res.status(201).json({ ids });
  }),
);

hotelRouter.post(
  '/stays/check-in-group',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const { stayIds } = parseBody(z.object({ stayIds: z.array(z.number().int()).min(2).max(20) }), req.body);
    await guestCheckInMany(stayIds);
    res.json({ ok: true });
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/check-in',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    await guestCheckIn(parseId(req.params.id));
    res.json({ ok: true });
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/checkout',
  requirePerm('hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ method: z.enum(['cash', 'card']) }), req.body, 'Выберите способ оплаты');
    const user = req.user!;
    const today = todayInClubTz();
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
      const quote = quoteStay(s.arrives_on, checkoutEnd(s.arrives_on, today), s.nightly_rate, s.weekend_rate);
      const charges = await client.query<{ product_id: number; name: string; price: number; qty: number }>(
        'SELECT product_id, name, price, qty FROM hotel_stay_charges WHERE stay_id = $1 ORDER BY id',
        [id],
      );
      const extras = charges.rows.reduce((sum, i) => sum + i.price * i.qty, 0);
      const folio = quote.amount + extras;
      const prepaid = Number(s.prepaid);
      const due = Math.max(0, folio - prepaid);
      // Уехал раньше: предоплата больше счёта — разницу возвращаем гостю тем же способом, что выбран при выезде
      const refund = Math.max(0, prepaid - folio);
      const sale = await client.query<{ id: number }>(
        `INSERT INTO sales (created_by, payment_method, total, note, shift_id, customer_id, stay_id)
         VALUES ($1, NULL, $2, $3, $4, $5, $6) RETURNING id`,
        [user.id, folio, `Гостиница #${id}, ${quote.nights} ноч.`, shift.id, s.customer_id, id],
      );
      const saleId = sale.rows[0].id;
      if (charges.rows.length) {
        const prods = await client.query<{ id: number; name: string; cost_price: number; track_stock: boolean; stock_qty: number }>(
          'SELECT id, name, cost_price, track_stock, stock_qty FROM products WHERE id = ANY($1::int[]) FOR UPDATE',
          [[...new Set(charges.rows.map((i) => i.product_id))]],
        );
        const byId = new Map(prods.rows.map((p) => [p.id, p]));
        const need = new Map<number, number>();
        for (const i of charges.rows) need.set(i.product_id, (need.get(i.product_id) ?? 0) + i.qty);
        for (const [pid, qty] of need) {
          const p = byId.get(pid);
          if (!p) throw new HttpError(400, 'Товар мини-бара больше не в каталоге', 'VALIDATION', 'items');
          if (p.track_stock && p.stock_qty < qty) throw new HttpError(409, `«${p.name}»: в наличии только ${p.stock_qty}`, 'OUT_OF_STOCK');
        }
        for (const i of charges.rows) {
          const p = byId.get(i.product_id)!;
          await client.query(
            `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [saleId, i.product_id, i.name, i.price, i.qty, i.price * i.qty, p.cost_price],
          );
          if (p.track_stock) {
            await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2', [i.qty, p.id]);
            await client.query(
              `INSERT INTO stock_moves (product_id, qty_delta, kind, sale_id, unit_cost, created_by) VALUES ($1, $2, 'sale', $3, $4, $5)`,
              [p.id, -i.qty, saleId, p.cost_price, user.id],
            );
          }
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
        [folio, saleId, shift.id, today, id],
      );
      await client.query(`UPDATE hotel_rooms SET status = 'dirty' WHERE id = $1`, [s.room_id]);
      await audit(client, user.id, 'hotel.checkout', 'hotel_stay', id, null, { nights: quote.nights, folio, prepaid, due, refund, method: b.method });
      return { due, refund };
    });
    res.json({ ok: true, ...result });
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/prepay',
  requirePerm('hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      z.object({ method: z.enum(['cash', 'card']), amount: z.number().int().positive('Сумма предоплаты больше нуля') }),
      req.body,
    );
    const user = req.user!;
    await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const stay = await client.query<{ status: string; arrives_on: string; departs_on: string; nightly_rate: number; weekend_rate: number | null; prepaid: string }>(
        `SELECT status, arrives_on::text, departs_on::text, nightly_rate, weekend_rate, prepaid FROM hotel_stays WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const s = stay.rows[0];
      if (!s || (s.status !== 'booked' && s.status !== 'in_house')) throw new HttpError(409, 'Предоплату можно принять по открытой брони', 'NOT_ACTIVE');
      const quote = quoteStay(s.arrives_on, s.departs_on, s.nightly_rate, s.weekend_rate);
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
    res.json({ ok: true });
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/charges',
  requirePerm('hotel.manage', 'hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!req.user!.modules.includes('bar')) throw new HttpError(400, 'Мини-бар берёт товары из каталога. Включите направление «Каталог и склад».', 'MODULE_OFF');
    const d = parseBody(z.object({ productId: z.number().int(), qty: z.number().int().min(1).max(99).optional().default(1) }), req.body);
    await withTx(async (client) => {
      const stay = await client.query<{ status: string }>('SELECT status FROM hotel_stays WHERE id = $1 FOR UPDATE', [id]);
      if (stay.rows[0]?.status !== 'in_house') throw new HttpError(409, 'Товар записывают гостю, который уже живёт', 'NOT_ACTIVE');
      const prod = await client.query<{ id: number; name: string; price: number; is_active: boolean; by_weight: boolean; track_stock: boolean; stock_qty: number }>(
        'SELECT id, name, price, is_active, by_weight, track_stock, stock_qty FROM products WHERE id = $1',
        [d.productId],
      );
      const p = prod.rows[0];
      if (!p || !p.is_active) throw new HttpError(400, 'Товар не найден или скрыт', 'VALIDATION', 'productId');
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
        [id, p.id, p.name, p.price, d.qty, req.user!.id],
      );
    });
    res.status(201).json({ ok: true });
  }),
);

hotelRouter.get(
  '/stays/:id(\\d+)/charges',
  requirePerm('hotel.manage', 'hotel.pay', 'reports.view'),
  asyncHandler(async (req, res) => {
    const { rows } = await query<{ id: number; product_id: number; name: string; price: number; qty: number; created_at: Date }>(
      'SELECT id, product_id, name, price, qty, created_at FROM hotel_stay_charges WHERE stay_id = $1 ORDER BY id',
      [parseId(req.params.id)],
    );
    res.json(rows.map((r) => ({ id: r.id, productId: r.product_id, name: r.name, price: r.price, qty: r.qty, createdAt: r.created_at })));
  }),
);

/** Ошибочно записанный товар убирают до выезда — иначе счёт гостя и склад расходятся */
hotelRouter.delete(
  '/stays/:id(\\d+)/charges/:chargeId(\\d+)',
  requirePerm('hotel.manage', 'hotel.pay'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const chargeId = parseId(req.params.chargeId);
    await withTx(async (client) => {
      const stay = await client.query<{ status: string }>('SELECT status FROM hotel_stays WHERE id = $1 FOR UPDATE', [id]);
      if (stay.rows[0]?.status !== 'in_house') throw new HttpError(409, 'Убрать товар можно, пока гость живёт в номере', 'NOT_ACTIVE');
      const del = await client.query<{ name: string; price: number; qty: number }>(
        'DELETE FROM hotel_stay_charges WHERE id = $1 AND stay_id = $2 RETURNING name, price, qty',
        [chargeId, id],
      );
      if (!del.rows[0]) throw new HttpError(404, 'Запись не найдена');
      await audit(client, req.user!.id, 'hotel.charge_remove', 'hotel_stay', id, del.rows[0], null);
    });
    res.json({ ok: true });
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/cancel',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    // Предоплату при отмене нельзя «потерять»: её возвращают (наличными или на карту) или оставляют клубу — решает сотрудник
    const b = parseBody(z.object({ prepaid: z.enum(['cash', 'card', 'keep']).optional() }), req.body ?? {});
    const user = req.user!;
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
    res.json({ ok: true });
  }),
);

hotelRouter.post(
  '/rooms/:id(\\d+)/clean',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const room = await pool.query(`UPDATE hotel_rooms SET status = 'free' WHERE id = $1 AND status = 'dirty' RETURNING id`, [id]);
    if (!room.rowCount) throw new HttpError(409, 'Убирать можно только номер после выезда', 'NOT_DIRTY');
    res.json({ ok: true });
  }),
);
