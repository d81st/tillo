import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { withTx, type Db } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { businessDayRange } from '../../core/lib/period.js';
import { businessTime } from '@modules/club/bookings/index.js';
import type { reservationSchema } from './cafe.reservations.schema.js';

/**
 * Брони столов кафе. Один стол — одна бронь на время (пересечения не пускаем);
 * гость пришёл — бронь превращается в открытый заказ за этим столом.
 */

export interface ReservationView {
  id: number;
  tableId: number | null;
  tableName: string | null;
  customerId: number;
  customerName: string;
  customerPhone: string;
  guests: number;
  startsAt: Date;
  endsAt: Date;
  minutes: number;
  note: string;
  status: 'booked' | 'arrived' | 'cancelled' | 'no_show';
  orderId: number | null;
  cancelReason: string;
}

const SELECT = `
  SELECT r.*, t.name AS table_name, c.name AS customer_name, c.phone AS customer_phone
  FROM cafe_reservations r
  JOIN customers c ON c.id = r.customer_id
  LEFT JOIN cafe_tables t ON t.id = r.table_id`;

function view(r: Record<string, unknown>): ReservationView {
  const starts = r.starts_at as Date;
  return {
    id: r.id as number,
    tableId: (r.table_id as number | null) ?? null,
    tableName: (r.table_name as string | null) ?? null,
    customerId: r.customer_id as number,
    customerName: r.customer_name as string,
    customerPhone: (r.customer_phone as string) ?? '',
    guests: r.guests as number,
    startsAt: starts,
    endsAt: new Date(starts.getTime() + (r.minutes as number) * 60_000),
    minutes: r.minutes as number,
    note: r.note as string,
    status: r.status as ReservationView['status'],
    orderId: (r.order_id as number | null) ?? null,
    cancelReason: r.cancel_reason as string,
  };
}

/** Брони дня (по времени бизнеса): сначала по времени */
export async function dayReservations(date: string) {
  const range = await businessDayRange(pool, date, date);
  const { rows } = await query(`${SELECT} WHERE r.starts_at >= $1 AND r.starts_at < $2 ORDER BY r.starts_at, r.id`, [range.from, range.to]);
  return rows.map(view);
}

/** Для зала: ожидаемые брони ближайших часов и опоздавшие (до часа) */
export async function upcomingReservations(db: Db, hours = 6) {
  const { rows } = await db.query(
    `${SELECT} WHERE r.status = 'booked' AND r.starts_at > now() - interval '60 minutes' AND r.starts_at < now() + make_interval(hours => $1) ORDER BY r.starts_at`,
    [hours],
  );
  return rows.map(view);
}

async function load(db: Db, id: number, lock = false) {
  const { rows } = await db.query(`${SELECT} WHERE r.id = $1 ${lock ? 'FOR UPDATE OF r' : ''}`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Бронь не найдена');
  return rows[0];
}

/** Стол свободен на это время: ни одной другой ожидаемой брони, пересекающейся по времени */
async function assertTableFree(db: Db, tableId: number, starts: Date, minutes: number, exceptId: number | null) {
  const t = await db.query<{ name: string; seats: number }>('SELECT name, seats FROM cafe_tables WHERE id = $1 AND is_active FOR UPDATE', [tableId]);
  if (!t.rows[0]) throw new HttpError(400, 'Стол не найден', 'VALIDATION', 'tableId');
  const ends = new Date(starts.getTime() + minutes * 60_000);
  const clash = await db.query<{ starts_at: Date; customer_name: string }>(
    `SELECT r.starts_at, c.name AS customer_name FROM cafe_reservations r JOIN customers c ON c.id = r.customer_id
     WHERE r.table_id = $1 AND r.status = 'booked' AND ($4::int IS NULL OR r.id <> $4)
       AND r.starts_at < $3 AND r.starts_at + make_interval(mins => r.minutes) > $2
     LIMIT 1`,
    [tableId, starts, ends, exceptId],
  );
  if (clash.rows[0]) {
    const at = businessTime(clash.rows[0].starts_at);
    throw new HttpError(409, `Стол «${t.rows[0].name}» уже забронирован на ${at} — ${clash.rows[0].customer_name}`, 'TABLE_BOOKED', 'tableId');
  }
  return t.rows[0];
}

export async function createReservation(d: z.infer<typeof reservationSchema>, userId: number) {
  const id = await withTx(async (client) => {
    const starts = new Date(d.startsAt);
    if (starts.getTime() < Date.now() - 10 * 60_000) throw new HttpError(400, 'Это время уже прошло', 'VALIDATION', 'startsAt');
    if (d.tableId) await assertTableFree(client, d.tableId, starts, d.minutes, null);
    const customerId = (await resolveCustomer(client, d))!;
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO cafe_reservations (table_id, customer_id, guests, starts_at, minutes, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [d.tableId, customerId, d.guests, starts, d.minutes, d.note, userId],
    );
    await audit(client, userId, 'cafe.reservation_create', 'cafe_reservation', rows[0].id, null, { tableId: d.tableId, startsAt: starts, guests: d.guests });
    return rows[0].id;
  });
  return view(await load(pool, id));
}

export async function updateReservation(id: number, d: z.infer<typeof reservationSchema>, userId: number) {
  await withTx(async (client) => {
    const cur = await load(client, id, true);
    if (cur.status !== 'booked') throw new HttpError(409, 'Бронь уже закрыта — изменить нельзя', 'RESERVATION_CLOSED');
    const starts = new Date(d.startsAt);
    if (d.tableId) await assertTableFree(client, d.tableId, starts, d.minutes, id);
    const customerId = (await resolveCustomer(client, d))!;
    await client.query(
      `UPDATE cafe_reservations SET table_id = $1, customer_id = $2, guests = $3, starts_at = $4, minutes = $5, note = $6 WHERE id = $7`,
      [d.tableId, customerId, d.guests, starts, d.minutes, d.note, id],
    );
    await audit(client, userId, 'cafe.reservation_update', 'cafe_reservation', id, { tableId: cur.table_id, startsAt: cur.starts_at }, { tableId: d.tableId, startsAt: starts });
  });
  return view(await load(pool, id));
}

/** Гость пришёл: за столом брони открывается заказ (стол должен быть назначен и свободен) */
export async function arriveReservation(id: number, userId: number) {
  await withTx(async (client) => {
    const cur = await load(client, id, true);
    if (cur.status !== 'booked') throw new HttpError(409, 'Бронь уже закрыта', 'RESERVATION_CLOSED');
    if (!cur.table_id) throw new HttpError(400, 'Назначьте стол — тогда откроем заказ', 'VALIDATION', 'tableId');
    const open = await client.query<{ id: number }>(`SELECT id FROM cafe_orders WHERE table_id = $1 AND status = 'open'`, [cur.table_id]);
    if (open.rows[0]) throw new HttpError(409, 'За этим столом ещё сидят — пересадите гостей или закройте заказ', 'TABLE_BUSY', 'tableId');
    const label = String(cur.customer_name).slice(0, 60);
    const o = await client.query<{ id: number }>(
      'INSERT INTO cafe_orders (table_id, guests, label, note, waiter_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [cur.table_id, cur.guests, label, cur.note ?? '', userId],
    );
    await client.query(`UPDATE cafe_reservations SET status = 'arrived', order_id = $1, closed_at = now(), closed_by = $2 WHERE id = $3`, [o.rows[0].id, userId, id]);
    await audit(client, userId, 'cafe.reservation_arrive', 'cafe_reservation', id, null, { orderId: o.rows[0].id });
  });
  return view(await load(pool, id));
}

export async function closeReservation(id: number, status: 'cancelled' | 'no_show', reason: string, userId: number) {
  await withTx(async (client) => {
    const cur = await load(client, id, true);
    if (cur.status !== 'booked') throw new HttpError(409, 'Бронь уже закрыта', 'RESERVATION_CLOSED');
    if (status === 'no_show' && (cur.starts_at as Date).getTime() > Date.now()) throw new HttpError(400, 'Время брони ещё не наступило', 'VALIDATION');
    await client.query(`UPDATE cafe_reservations SET status = $1, cancel_reason = $2, closed_at = now(), closed_by = $3 WHERE id = $4`, [status, reason, userId, id]);
    await audit(client, userId, status === 'cancelled' ? 'cafe.reservation_cancel' : 'cafe.reservation_no_show', 'cafe_reservation', id, null, null, reason);
  });
  return view(await load(pool, id));
}
