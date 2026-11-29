import type { BookingBody } from './bookings.schema.js';
import { pool, query } from '../../../db/pool.js';
import { HttpError } from '../../../middleware/errors.js';
import { audit } from '../../../core/lib/audit.js';
import { withTx, type Db } from '../../../core/lib/db.js';
import { resolveCustomer } from '../../../core/lib/customers.js';
import { businessDayRange } from '../../../core/lib/period.js';
import { getSettings } from '../../../core/lib/settings.js';
import { businessTime, expireBookings } from './bookings.expiry.js';
import { config } from '../../../config.js';
import { BOOKING_MIN_MINUTES } from './bookings.schema.js';

const BOOKING_COLS = `
  b.id, b.station_id, st.name AS station_name, st.zone AS station_zone, b.customer_id, c.name AS customer_name,
  c.phone AS customer_phone, b.starts_at, b.ends_at, b.status, b.unlimited, b.players_count, b.note, b.session_id,
  b.created_at, COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by,
  b.closed_at, COALESCE(NULLIF(cu.full_name, ''), cu.username) AS closed_by, b.cancel_reason`;

const BOOKING_FROM = `
  FROM bookings b
  JOIN stations st ON st.id = b.station_id
  LEFT JOIN customers c ON c.id = b.customer_id
  LEFT JOIN users u ON u.id = b.created_by
  LEFT JOIN users cu ON cu.id = b.closed_by`;

export function bookingView(r: Record<string, unknown>, graceMin: number) {
  const starts = new Date(r.starts_at as string);
  const ends = new Date(r.ends_at as string);
  const now = Date.now();
  const booked = r.status === 'booked';
  return {
    id: r.id as number,
    stationId: r.station_id as number,
    stationName: r.station_name as string,
    stationZone: (r.station_zone as string) || '',
    customerId: (r.customer_id as number | null) ?? null,
    customerName: (r.customer_name as string) || (r.note as string) || 'Турнир',
    customerPhone: (r.customer_phone as string) || '',
    startsAt: starts.toISOString(),
    endsAt: ends.toISOString(),
    minutes: Math.round((ends.getTime() - starts.getTime()) / 60_000),
    /** «Без лимита» (VIP): стол до закрытия клуба, оплата по факту */
    unlimited: !!r.unlimited,
    status: r.status as 'booked' | 'arrived' | 'cancelled' | 'no_show',
    /** Время брони наступило, клиента ждём */
    waiting: booked && now >= starts.getTime(),
    /** Прошло «опаздывает» минут от начала */
    late: booked && now >= starts.getTime() + graceMin * 60_000,
    playersCount: (r.players_count as number | null) ?? null,
    note: (r.note as string) ?? '',
    sessionId: (r.session_id as number | null) ?? null,
    createdBy: (r.created_by as string | null) ?? null,
    createdAt: r.created_at,
    closedBy: (r.closed_by as string | null) ?? null,
    closedAt: r.closed_at ?? null,
    cancelReason: (r.cancel_reason as string) ?? '',
  };
}

/** Ожидаемые брони на ближайшие часы — для пульта и карточек точек */
export async function upcomingBookings(db: Db, hours = 12) {
  await expireBookings(db);
  const s = await getSettings(db);
  const { rows } = await db.query(
    `SELECT ${BOOKING_COLS} ${BOOKING_FROM}
     WHERE b.status = 'booked' AND b.ends_at > now() AND b.starts_at < now() + make_interval(hours => $1)
     ORDER BY b.starts_at`,
    [hours],
  );
  return rows.map((r) => bookingView(r, s.bookingGraceMin));
}

/** Итоги броней за период — для отчётов (по времени начала брони) */
export async function bookingStats(db: Db, from: Date, to: Date) {
  const { rows } = await db.query<{ total: number; arrived: number; no_show: number; cancelled: number; booked: number }>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'arrived')::int AS arrived,
            COUNT(*) FILTER (WHERE status = 'no_show')::int AS no_show,
            COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            COUNT(*) FILTER (WHERE status = 'booked')::int AS booked
     FROM bookings WHERE starts_at >= $1 AND starts_at < $2`,
    [from, to],
  );
  const r = rows[0];
  return { total: r.total, arrived: r.arrived, noShow: r.no_show, cancelled: r.cancelled, booked: r.booked };
}

/** Общие проверки при записи и изменении брони; возвращает время начала и конца */
async function checkBooking(db: Db, b: BookingBody, excludeId?: number) {
  const s = await getSettings(db);
  const st = await db.query<{ name: string; is_active: boolean }>('SELECT name, is_active FROM stations WHERE id = $1', [b.stationId]);
  if (!st.rows[0]) throw new HttpError(400, 'Точка не найдена', 'VALIDATION', 'stationId');
  if (!st.rows[0].is_active) throw new HttpError(400, `«${st.rows[0].name}» выключена`, 'VALIDATION', 'stationId');
  const starts = new Date(b.startsAt);
  let ends: Date;
  if (b.unlimited) {
    // До ближайшего закрытия клуба после начала брони, но не дольше 12 часов
    const c = await db.query<{ close_at: Date }>(
      `SELECT CASE WHEN d.c1 > $1 THEN d.c1 ELSE d.c1 + interval '1 day' END AS close_at
       FROM (SELECT ((($1::timestamptz AT TIME ZONE $2)::date + close_time) AT TIME ZONE $2) AS c1
             FROM business_settings WHERE business_id = app_business_id()) d`,
      [starts, config.businessTimezone],
    );
    const closeAt = c.rows[0] ? new Date(c.rows[0].close_at).getTime() : starts.getTime() + 12 * 3_600_000;
    ends = new Date(Math.min(closeAt, starts.getTime() + 12 * 3_600_000));
    if (ends.getTime() - starts.getTime() < BOOKING_MIN_MINUTES * 60_000) {
      throw new HttpError(400, `До закрытия клуба меньше ${BOOKING_MIN_MINUTES} минут — выберите время раньше`, 'VALIDATION', 'startsAt');
    }
  } else {
    if (!b.minutes) throw new HttpError(400, 'Укажите длительность брони', 'VALIDATION', 'minutes');
    ends = new Date(starts.getTime() + b.minutes * 60_000);
  }
  if (starts.getTime() < Date.now() - 5 * 60_000) throw new HttpError(400, 'Время брони уже прошло', 'VALIDATION', 'startsAt');
  if (starts.getTime() > Date.now() + s.bookingDaysAhead * 86_400_000) {
    throw new HttpError(400, `Бронировать можно не дальше чем на ${s.bookingDaysAhead} дн. вперёд`, 'VALIDATION', 'startsAt');
  }
  // Точка сейчас занята сессией с лимитом, которая закончится позже начала брони
  const busy = await db.query<{ started_at: Date; planned_minutes: number | null; paused_seconds: number }>(
    `SELECT started_at, planned_minutes, paused_seconds FROM sessions WHERE station_id = $1 AND status = 'active'`,
    [b.stationId],
  );
  const a = busy.rows[0];
  if (a && a.planned_minutes !== null) {
    const freeAt = new Date(a.started_at).getTime() + (a.planned_minutes * 60 + a.paused_seconds) * 1000;
    if (freeAt > starts.getTime()) {
      throw new HttpError(409, `«${st.rows[0].name}» занята до ${businessTime(new Date(freeAt))}`, 'STATION_BUSY', 'startsAt');
    }
  }
  // Пересечение с другой бронью — понятное сообщение до того, как сработает ограничение базы
  const clash = await db.query<{ starts_at: Date; ends_at: Date; name: string }>(
    `SELECT b.starts_at, b.ends_at, COALESCE(c.name, b.note, 'Турнир') AS name FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id
     WHERE b.station_id = $1 AND b.status = 'booked' AND b.id IS DISTINCT FROM $4
       AND tstzrange(b.starts_at, b.ends_at) && tstzrange($2, $3) LIMIT 1`,
    [b.stationId, starts, ends, excludeId ?? null],
  );
  if (clash.rows[0]) {
    const c = clash.rows[0];
    throw new HttpError(409, `На это время уже бронь: ${businessTime(c.starts_at)}–${businessTime(c.ends_at)}, ${c.name}`, 'BOOKING_OVERLAP', 'startsAt');
  }
  return { starts, ends };
}

function overlapError(err: unknown): never {
  if ((err as { code?: string }).code === '23P01') {
    throw new HttpError(409, 'На это время точка уже забронирована', 'BOOKING_OVERLAP', 'startsAt');
  }
  throw err;
}

async function loadBooking(db: Db, id: number, forUpdate = false) {
  const { rows } = await db.query(`SELECT ${BOOKING_COLS} ${BOOKING_FROM} WHERE b.id = $1 ${forUpdate ? 'FOR UPDATE OF b' : ''}`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Бронь не найдена');
  return rows[0];
}

/** Брони на день клуба (все статусы) вместе со списком точек и настройками броней */
export async function dayBookings(date: string) {
  const range = await businessDayRange(pool, date, date);
  await expireBookings(pool);
  const s = await getSettings(pool);
  const [stations, rows] = await Promise.all([
    query(`SELECT id, name, zone, icon, hourly_rate FROM stations WHERE is_active ORDER BY sort_order, id`),
    query(
      `SELECT ${BOOKING_COLS} ${BOOKING_FROM}
       WHERE b.starts_at < $2 AND b.ends_at > $1
       ORDER BY b.starts_at, b.id`,
      [range.from, range.to],
    ),
  ]);
  return ({
    date,
    openTime: s.openTime,
    closeTime: s.closeTime,
    graceMin: s.bookingGraceMin,
    noShowMin: s.bookingNoShowMin,
    daysAhead: s.bookingDaysAhead,
    stations: stations.rows.map((r) => ({ id: r.id, name: r.name, zone: r.zone || '', icon: r.icon || 'station', hourlyRate: Number(r.hourly_rate) })),
    rows: rows.rows.map((r) => bookingView(r, s.bookingGraceMin)),
  });
}

export async function listUpcoming() {
  return ({ rows: await upcomingBookings(pool) });
}

export async function monthCounts(month: string) {
  const { rows } = await query<{ d: string; booked: number; done: number }>(
    `SELECT to_char((b.starts_at AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS d,
            COUNT(*) FILTER (WHERE b.status = 'booked')::int AS booked,
            COUNT(*) FILTER (WHERE b.status IN ('arrived', 'no_show'))::int AS done
     FROM bookings b
     WHERE b.status <> 'cancelled'
       AND b.starts_at >= ($1::date::timestamp AT TIME ZONE $2)
       AND b.starts_at < (($1::date + interval '1 month')::timestamp AT TIME ZONE $2)
     GROUP BY 1 ORDER BY 1`,
    [`${month}-01`, config.businessTimezone],
  );
  return ({ month, days: rows.map((r) => ({ date: r.d, booked: r.booked, done: r.done })) });
}

export async function customerBookings(id: number) {
  await expireBookings(pool);
  const s = await getSettings(pool);
  const { rows } = await query(`SELECT ${BOOKING_COLS} ${BOOKING_FROM} WHERE b.customer_id = $1 ORDER BY b.starts_at DESC LIMIT 20`, [id]);
  const stats = await query<{ total: number; arrived: number; no_show: number; cancelled: number }>(
    `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'arrived')::int AS arrived,
            COUNT(*) FILTER (WHERE status = 'no_show')::int AS no_show, COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
     FROM bookings WHERE customer_id = $1`,
    [id],
  );
  const st = stats.rows[0];
  return ({
    total: st.total,
    arrived: st.arrived,
    noShow: st.no_show,
    cancelled: st.cancelled,
    rows: rows.map((r) => bookingView(r, s.bookingGraceMin)),
  });
}

export async function createBooking(b: BookingBody, userId: number) {
  const id = await withTx(async (client) => {
    await expireBookings(client);
    // Записи одной точки идут по очереди: две одновременные брони не проскочат проверку
    await client.query('SELECT id FROM stations WHERE id = $1 FOR UPDATE', [b.stationId]);
    const { starts, ends } = await checkBooking(client, b);
    const customerId = (await resolveCustomer(client, b))!;
    try {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO bookings (station_id, customer_id, starts_at, ends_at, unlimited, players_count, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [b.stationId, customerId, starts, ends, b.unlimited, b.playersCount ?? null, b.note, userId],
      );
      await audit(client, userId, 'booking.create', 'booking', rows[0].id, null, { stationId: b.stationId, customerId, startsAt: starts, minutes: b.minutes ?? null, unlimited: b.unlimited });
      return rows[0].id;
    } catch (err) {
      overlapError(err);
    }
  });
  const s = await getSettings(pool);
  return (bookingView(await loadBooking(pool, id), s.bookingGraceMin));
}

export async function updateBooking(id: number, b: BookingBody, userId: number) {
  await withTx(async (client) => {
    await expireBookings(client);
    const cur = await loadBooking(client, id, true);
    if (cur.status !== 'booked') throw new HttpError(409, 'Бронь уже закрыта — изменить нельзя', 'BOOKING_CLOSED');
    await client.query('SELECT id FROM stations WHERE id = $1 FOR UPDATE', [b.stationId]);
    const { starts, ends } = await checkBooking(client, b, id);
    const customerId = (await resolveCustomer(client, b))!;
    try {
      await client.query(
        `UPDATE bookings SET station_id = $1, customer_id = $2, starts_at = $3, ends_at = $4, unlimited = $5, players_count = $6, note = $7, updated_at = now()
         WHERE id = $8`,
        [b.stationId, customerId, starts, ends, b.unlimited, b.playersCount ?? null, b.note, id],
      );
    } catch (err) {
      overlapError(err);
    }
    await audit(
      client,
      userId,
      'booking.update',
      'booking',
      id,
      { stationId: cur.station_id, customerId: cur.customer_id, startsAt: cur.starts_at, endsAt: cur.ends_at },
      { stationId: b.stationId, customerId, startsAt: starts, endsAt: ends },
    );
  });
  const s = await getSettings(pool);
  return (bookingView(await loadBooking(pool, id), s.bookingGraceMin));
}

export async function cancelBooking(id: number, reason: string, userId: number) {
  await withTx(async (client) => {
    const cur = await loadBooking(client, id, true);
    if (cur.status !== 'booked') throw new HttpError(409, 'Бронь уже закрыта', 'BOOKING_CLOSED');
    await client.query(
      `UPDATE bookings SET status = 'cancelled', cancel_reason = $1, closed_at = now(), closed_by = $2, updated_at = now() WHERE id = $3`,
      [reason, userId, id],
    );
    await audit(client, userId, 'booking.cancel', 'booking', id, null, null, reason);
  });
  return ({ ok: true });
}

export async function markNoShow(id: number, userId: number) {
  await withTx(async (client) => {
    const cur = await loadBooking(client, id, true);
    if (cur.status !== 'booked') throw new HttpError(409, 'Бронь уже закрыта', 'BOOKING_CLOSED');
    if (new Date(cur.starts_at).getTime() > Date.now()) {
      throw new HttpError(400, `Время брони ещё не наступило (${businessTime(cur.starts_at)})`, 'VALIDATION');
    }
    await client.query(
      `UPDATE bookings SET status = 'no_show', closed_at = now(), closed_by = $1, updated_at = now() WHERE id = $2`,
      [userId, id],
    );
    await audit(client, userId, 'booking.no_show', 'booking', id);
  });
  return ({ ok: true });
}

async function cancelMatchHolds(db: Db, matchIds: number[], userId: number, reason: string) {
  if (!matchIds.length) return;
  await db.query(
    `UPDATE bookings SET status = 'cancelled', cancel_reason = $3, closed_at = now(), closed_by = $2, updated_at = now()
     WHERE tournament_match_id = ANY($1::int[]) AND status = 'booked'`,
    [matchIds, userId, reason],
  );
}

/** Снять брони матча: расписание убрали или матч уже сыгран */
export async function releaseTournamentHolds(db: Db, matchId: number, userId: number, reason: string) {
  await cancelMatchHolds(db, [matchId], userId, reason);
}

/** Снять брони всех матчей турнира (отмена турнира) */
export async function releaseTournamentHoldsForTournament(db: Db, tournamentId: number, userId: number, reason: string) {
  const { rows } = await db.query<{ id: number }>('SELECT id FROM tournament_matches WHERE tournament_id = $1', [tournamentId]);
  await cancelMatchHolds(db, rows.map((r) => r.id), userId, reason);
}

/**
 * Матч занимает точки на своё время. Старые брони этого матча снимаются.
 * Без времени или без точек новые брони не ставятся. Модуль «Бронирование» нужен, только когда точки занимают.
 */
export async function replaceTournamentHolds(
  db: Db,
  input: { matchId: number; title: string; startsAt: Date | null; stationIds: number[]; minutes: number; userId: number },
) {
  await cancelMatchHolds(db, [input.matchId], input.userId, 'Расписание матча изменено');
  if (!input.startsAt || input.stationIds.length === 0) return;
  const mods = await db.query<{ on: boolean }>(
    `SELECT 'bookings' = ANY(modules) AS on FROM business_settings WHERE business_id = app_business_id()`,
  );
  if (!mods.rows[0]?.on) {
    throw new HttpError(400, 'Чтобы матч занял точки, включите модуль «Бронирование»', 'MODULE_OFF', 'stationIds');
  }
  const ends = new Date(input.startsAt.getTime() + input.minutes * 60_000);
  for (const stationId of [...input.stationIds].sort((a, b) => a - b)) {
    await db.query('SELECT id FROM stations WHERE id = $1 FOR UPDATE', [stationId]);
    const clash = await db.query<{ name: string; starts_at: Date }>(
      `SELECT st.name, b.starts_at FROM bookings b JOIN stations st ON st.id = b.station_id
       WHERE b.station_id = $1 AND b.status = 'booked' AND tstzrange(b.starts_at, b.ends_at) && tstzrange($2, $3) LIMIT 1`,
      [stationId, input.startsAt, ends],
    );
    if (clash.rows[0]) {
      throw new HttpError(
        409,
        `«${clash.rows[0].name}» уже занята в ${businessTime(clash.rows[0].starts_at)}`,
        'BOOKING_OVERLAP',
        'stationIds',
      );
    }
    try {
      await db.query(
        `INSERT INTO bookings (station_id, customer_id, starts_at, ends_at, note, created_by, tournament_match_id)
         VALUES ($1, NULL, $2, $3, $4, $5, $6)`,
        [stationId, input.startsAt, ends, input.title.slice(0, 300), input.userId, input.matchId],
      );
    } catch (err) {
      overlapError(err);
    }
  }
}
