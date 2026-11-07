import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { requireModule } from '../../lib/modules.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { withTx, type Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { resolveCustomer } from '../../lib/customers.js';
import { settle } from '../../lib/settlement.js';
import { todayInClubTz } from '../../lib/clock.js';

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
  status: 'booked' | 'in_house';
  note: string;
  guest: string | null;
}

function nightsBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.max(1, Math.round(ms / 86_400_000));
}

async function assertRoomFree(db: Db, roomId: number, arrives: string, departs: string, exceptStayId?: number) {
  const clash = await db.query(
    `SELECT 1 FROM hotel_stays
     WHERE room_id = $1 AND status IN ('booked', 'in_house') AND id IS DISTINCT FROM $4
       AND arrives_on < $3::date AND departs_on > $2::date
     LIMIT 1`,
    [roomId, arrives, departs, exceptStayId ?? null],
  );
  if (clash.rowCount) throw new HttpError(409, 'Номер уже занят на эти даты', 'ROOM_BUSY', 'roomId');
}

hotelRouter.get(
  '/board',
  requirePerm('hotel.manage', 'hotel.pay', 'reports.view'),
  asyncHandler(async (_req, res) => {
    const today = todayInClubTz();
    const [rooms, stays] = await Promise.all([
      query<{ id: number; name: string; floor: string; beds: number; nightly_rate: number; status: RoomStatus; is_active: boolean; sort_order: number }>(
        `SELECT id, name, floor, beds, nightly_rate, status, is_active, sort_order
         FROM hotel_rooms WHERE is_active ORDER BY sort_order, name`,
      ),
      query<StayRow>(
        `SELECT s.id, s.room_id, s.guest_name, s.phone, s.arrives_on::text, s.departs_on::text, s.nightly_rate, s.status, s.note,
                COALESCE(c.name, NULLIF(s.guest_name, '')) AS guest
         FROM hotel_stays s LEFT JOIN customers c ON c.id = s.customer_id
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
        status: r.status,
        stays: (byRoom.get(r.id) ?? []).map((s) => ({
          id: s.id,
          guestName: s.guest || s.guest_name,
          phone: s.phone,
          arrivesOn: s.arrives_on,
          departsOn: s.departs_on,
          nightlyRate: s.nightly_rate,
          status: s.status,
          note: s.note,
          nights: nightsBetween(s.arrives_on, s.departs_on),
        })),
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
      }),
      req.body,
    );
    try {
      const { rows } = await pool.query(
        `INSERT INTO hotel_rooms (name, floor, beds, nightly_rate) VALUES ($1, $2, $3, $4) RETURNING id`,
        [d.name, d.floor, d.beds, d.nightlyRate],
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
      const room = await client.query<{ id: number; nightly_rate: number; status: string }>(
        'SELECT id, nightly_rate, status FROM hotel_rooms WHERE id = $1 AND is_active FOR UPDATE',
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
        `INSERT INTO hotel_stays (room_id, customer_id, guest_name, phone, arrives_on, departs_on, nightly_rate, status, note, created_by, checked_in_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $8 = 'in_house' THEN now() ELSE NULL END) RETURNING id`,
        [d.roomId, customerId, customerId ? '' : d.guestName, d.phone.trim(), d.arrivesOn, d.departsOn, r.nightly_rate, status, d.note, req.user!.id],
      );
      if (d.checkIn) await client.query(`UPDATE hotel_rooms SET status = 'occupied' WHERE id = $1`, [d.roomId]);
      return rows[0].id;
    });
    res.status(201).json({ id });
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/check-in',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    await withTx(async (client) => {
      const stay = await client.query<{ status: string; room_id: number; arrives_on: string }>(
        'SELECT status, room_id, arrives_on::text FROM hotel_stays WHERE id = $1 FOR UPDATE',
        [id],
      );
      const s = stay.rows[0];
      if (!s) throw new HttpError(404, 'Проживание не найдено');
      if (s.status !== 'booked') throw new HttpError(409, 'Гость уже заселён или бронь закрыта', 'NOT_ACTIVE');
      const today = todayInClubTz();
      if (s.arrives_on > today) throw new HttpError(400, 'День заезда ещё не наступил', 'VALIDATION', 'arrivesOn');
      const room = await client.query<{ status: string }>('SELECT status FROM hotel_rooms WHERE id = $1 FOR UPDATE', [s.room_id]);
      if (room.rows[0]?.status === 'occupied') throw new HttpError(409, 'В номере уже живут', 'ROOM_BUSY');
      await client.query(`UPDATE hotel_stays SET status = 'in_house', checked_in_at = now() WHERE id = $1`, [id]);
      await client.query(`UPDATE hotel_rooms SET status = 'occupied' WHERE id = $1`, [s.room_id]);
    });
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
    await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const stay = await client.query<{
        status: string; room_id: number; arrives_on: string; departs_on: string; nightly_rate: number; customer_id: number | null; guest_name: string;
      }>(
        `SELECT status, room_id, arrives_on::text, departs_on::text, nightly_rate, customer_id, guest_name
         FROM hotel_stays WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const s = stay.rows[0];
      if (!s) throw new HttpError(404, 'Проживание не найдено');
      if (s.status !== 'in_house') throw new HttpError(409, 'Сначала заселите гостя', 'NOT_ACTIVE');
      const n = today <= s.arrives_on ? 1 : nightsBetween(s.arrives_on, today);
      const due = s.nightly_rate * n;
      const sale = await client.query<{ id: number }>(
        `INSERT INTO sales (created_by, payment_method, total, note, shift_id, customer_id, stay_id)
         VALUES ($1, NULL, $2, $3, $4, $5, $6) RETURNING id`,
        [user.id, due, `Гостиница #${id}, ${n} ноч.`, shift.id, s.customer_id, id],
      );
      const saleId = sale.rows[0].id;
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
      await client.query(
        `UPDATE hotel_stays SET status = 'checked_out', total = $1, sale_id = $2, shift_id = $3, checked_out_at = now(),
                departs_on = GREATEST(arrives_on + 1, $4::date)
         WHERE id = $5`,
        [due, saleId, shift.id, today, id],
      );
      await client.query(`UPDATE hotel_rooms SET status = 'dirty' WHERE id = $1`, [s.room_id]);
      await audit(client, user.id, 'hotel.checkout', 'hotel_stay', id, null, { nights: n, due, method: b.method });
    });
    res.json({ ok: true });
  }),
);

hotelRouter.post(
  '/stays/:id(\\d+)/cancel',
  requirePerm('hotel.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    await withTx(async (client) => {
      const stay = await client.query<{ status: string; room_id: number }>('SELECT status, room_id FROM hotel_stays WHERE id = $1 FOR UPDATE', [id]);
      const s = stay.rows[0];
      if (!s) throw new HttpError(404, 'Проживание не найдено');
      if (s.status !== 'booked') throw new HttpError(409, 'Заселённого гостя можно только выселить с оплатой', 'NOT_ACTIVE');
      await client.query(`UPDATE hotel_stays SET status = 'cancelled' WHERE id = $1`, [id]);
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
