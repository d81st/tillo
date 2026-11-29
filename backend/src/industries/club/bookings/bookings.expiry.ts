import { HttpError } from '../../../middleware/errors.js';
import { config } from '../../../config.js';
import { audit } from '../../../core/lib/audit.js';
import type { Db } from '../../../core/lib/db.js';
import { getSettings } from '../../../core/lib/settings.js';

/**
 * Брони точек. Ожидаемая бронь (booked) держит точку на своё время:
 * клиента без брони на этот стол можно посадить только так, чтобы он освободил его к началу брони.
 */

/** За сколько минут до брони на стол уже нельзя посадить «без лимита» */
export const BOOKING_HOLD_MIN = 120;

export function businessTime(d: Date | string): string {
  return new Date(d).toLocaleTimeString('ru-RU', { timeZone: config.businessTimezone, hour: '2-digit', minute: '2-digit' });
}

/**
 * Брони, по которым клиент так и не пришёл (прошло «не пришёл» минут от начала), становятся no_show.
 * Вызывается при каждом чтении и изменении броней — отдельный планировщик не нужен.
 */
export async function expireBookings(db: Db): Promise<void> {
  const s = await getSettings(db);
  const { rows } = await db.query<{ id: number }>(
    `UPDATE bookings SET status = 'no_show', closed_at = now(), updated_at = now()
     WHERE status = 'booked' AND starts_at + make_interval(mins => $1) < now()
     RETURNING id`,
    [s.bookingNoShowMin],
  );
  for (const r of rows) {
    await audit(db, null, 'booking.no_show', 'booking', r.id, null, { auto: true }, `Не пришёл: прошло ${s.bookingNoShowMin} мин от начала`);
  }
}

interface NextBooking {
  id: number;
  starts_at: Date;
  ends_at: Date;
  customer_name: string;
}

/** Ближайшая ожидаемая бронь точки (идущая сейчас или будущая) */
export async function nextBooking(db: Db, stationId: number, exceptId?: number): Promise<NextBooking | null> {
  const { rows } = await db.query<NextBooking>(
    `SELECT b.id, b.starts_at, b.ends_at, COALESCE(c.name, b.note, 'Турнир') AS customer_name
     FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id
     WHERE b.station_id = $1 AND b.status = 'booked' AND b.ends_at > now() AND b.id IS DISTINCT FROM $2
     ORDER BY b.starts_at LIMIT 1`,
    [stationId, exceptId ?? null],
  );
  return rows[0] ?? null;
}

/**
 * Можно ли занять точку на plannedMinutes (null — без лимита), не сорвав бронь.
 * Бронь уже началась — стол держим для клиента (он опаздывает). Бронь скоро — только «по времени», до её начала.
 */
export async function assertNoBookingConflict(
  db: Db,
  stationId: number,
  plannedMinutes: number | null,
  opts: { exceptBookingId?: number; field?: string } = {},
): Promise<void> {
  const modules = await db.query<{ on: boolean }>(
    `SELECT 'bookings' = ANY(modules) AS on FROM business_settings WHERE business_id = app_business_id()`,
  );
  if (!modules.rows[0]?.on) return;
  await expireBookings(db);
  const nb = await nextBooking(db, stationId, opts.exceptBookingId);
  if (!nb) return;
  const field = opts.field ?? 'minutes';
  const left = Math.floor((new Date(nb.starts_at).getTime() - Date.now()) / 60_000);
  const at = businessTime(nb.starts_at);
  if (left <= 0) {
    throw new HttpError(409, `Точка забронирована на ${at} — ${nb.customer_name}. Клиент опаздывает: отметьте «Пришёл» или «Не пришёл»`, 'BOOKED_NOW', field);
  }
  if (plannedMinutes === null) {
    if (left <= BOOKING_HOLD_MIN) {
      throw new HttpError(409, `В ${at} здесь бронь — запустите «по времени», не дольше ${left} мин`, 'BOOKING_SOON', field);
    }
    return;
  }
  if (plannedMinutes > left) {
    throw new HttpError(409, `В ${at} здесь бронь — время не больше ${left} мин`, 'BOOKING_SOON', field);
  }
}
