import type { z } from 'zod';
import type { Db } from '../../core/lib/db.js';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { addDays, nightPrices, quoteStay, type SeasonSpan } from './hotel.bill.js';
import type { seasonSchema } from './hotel.schema.js';

export async function loadSeasons(db: Db): Promise<SeasonSpan[]> {
  const { rows } = await db.query<{ starts_on: string; ends_on: string; nightly_rate: number; weekend_rate: number | null }>(
    `SELECT starts_on::text, ends_on::text, nightly_rate, weekend_rate
     FROM hotel_seasons WHERE is_active ORDER BY starts_on DESC`,
  );
  return rows.map((r) => ({
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    nightlyRate: r.nightly_rate,
    weekendRate: r.weekend_rate,
  }));
}

/** Зафиксировать цену ночей. Старые проживания без строк считаются по цене номера, как раньше. */
export async function writeStayNights(db: Db, stayId: number, arrives: string, departs: string, weekday: number, weekend: number | null) {
  const nights = nightPrices(arrives, departs, weekday, weekend, await loadSeasons(db));
  if (!nights.length) return;
  await db.query(
    `INSERT INTO hotel_stay_nights (stay_id, night, amount)
     SELECT $1, x.night::date, x.amount FROM unnest($2::date[], $3::bigint[]) AS x(night, amount)`,
    [stayId, nights.map((n) => n.night), nights.map((n) => n.amount)],
  );
}

/**
 * Счёт по зафиксированным ночам до даты выезда (сама дата не включается).
 * null — проживание создано до ночных цен, считаем по тарифу номера.
 */
export async function stayBill(
  db: Db,
  stay: { id: number; arrives_on: string; nightly_rate: number; weekend_rate: number | null },
  untilExclusive: string,
): Promise<{ nights: number; amount: number } | null> {
  const { rows } = await db.query<{ night: string; amount: string }>(
    `SELECT night::text AS night, amount FROM hotel_stay_nights WHERE stay_id = $1 ORDER BY night`,
    [stay.id],
  );
  if (!rows.length) return null;
  const kept = rows.filter((r) => r.night < untilExclusive);
  let amount = kept.reduce((sum, r) => sum + Number(r.amount), 0);
  let nights = kept.length;
  const last = rows[rows.length - 1].night;
  const next = addDays(last, 1);
  if (untilExclusive > next) {
    const extra = quoteStay(next, untilExclusive, stay.nightly_rate, stay.weekend_rate, await loadSeasons(db));
    amount += extra.amount;
    nights += extra.nights;
  }
  return { nights, amount };
}

export async function listSeasons() {
  const { rows } = await query(
    `SELECT id, name, starts_on::text AS starts_on, ends_on::text AS ends_on, nightly_rate, weekend_rate, is_active
     FROM hotel_seasons ORDER BY is_active DESC, starts_on DESC, id DESC`,
  );
  return rows.map((r) => ({
    id: r.id as number,
    name: r.name as string,
    startsOn: r.starts_on as string,
    endsOn: r.ends_on as string,
    nightlyRate: r.nightly_rate as number,
    weekendRate: (r.weekend_rate as number | null) ?? null,
    isActive: r.is_active as boolean,
  }));
}

export async function saveSeason(d: z.infer<typeof seasonSchema>) {
  if (d.endsOn < d.startsOn) throw new HttpError(400, 'Конец сезона не раньше начала', 'VALIDATION', 'endsOn');
  const { rows } = await pool.query(
    `INSERT INTO hotel_seasons (name, starts_on, ends_on, nightly_rate, weekend_rate) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [d.name, d.startsOn, d.endsOn, d.nightlyRate, d.weekendRate || null],
  );
  return { id: rows[0].id as number };
}

export async function hideSeason(id: number) {
  const { rowCount } = await query('UPDATE hotel_seasons SET is_active = FALSE WHERE id = $1 AND is_active', [id]);
  if (!rowCount) throw new HttpError(404, 'Сезон не найден');
  return { ok: true };
}
