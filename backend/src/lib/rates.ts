import { HttpError } from '../middleware/errors.js';
import { calcAmount, minutesForAmount, type SessionMode } from '../modules/sessions/billing.js';
import { clubLocalNow, inWindow, minutesUntil, timeToMinutes } from './clock.js';
import type { Db } from './db.js';

export interface StationForRate {
  id: number;
  type: string;
  hourly_rate: number;
  group_enabled: boolean;
  group_rate: number | null;
}

export interface RatePlanRow {
  id: number;
  name: string;
  station_type: string | null;
  station_id: number | null;
  starts_at: string;
  ends_at: string;
  days_mask: number;
  hourly_rate: number;
  priority: number;
}

/** Выбор тарифного плана на момент старта; конкретная точка важнее типа, затем приоритет */
export function pickRatePlan(plans: RatePlanRow[], station: StationForRate, at: Date = new Date()): RatePlanRow | null {
  const { minutesOfDay, dow } = clubLocalNow(at);
  const fits = plans.filter(
    (p) =>
      (p.station_id === station.id || (p.station_id === null && (p.station_type === null || p.station_type === station.type))) &&
      (p.days_mask & (1 << dow)) !== 0 &&
      inWindow(minutesOfDay, timeToMinutes(p.starts_at), timeToMinutes(p.ends_at)),
  );
  fits.sort(
    (a, b) =>
      Number(b.station_id !== null) - Number(a.station_id !== null) || b.priority - a.priority || a.id - b.id,
  );
  return fits[0] ?? null;
}

export interface RateChoice {
  rate: number;
  rateKind: 'standard' | 'group';
  ratePlanId: number | null;
  ratePlanName: string | null;
}

export async function resolveRate(
  db: Db,
  station: StationForRate,
  rateKind: 'standard' | 'group' | undefined,
  playersCount: number | undefined,
): Promise<RateChoice> {
  if (station.group_enabled) {
    if (!playersCount) throw new HttpError(400, 'Укажите, сколько человек', 'VALIDATION', 'playersCount');
    if ((rateKind ?? 'standard') === 'group') {
      if (playersCount < 3) throw new HttpError(400, 'Групповой тариф — от 3 человек', 'VALIDATION', 'rateKind');
      if (!station.group_rate) throw new HttpError(400, 'Групповой тариф не настроен для этой точки');
      return { rate: station.group_rate, rateKind: 'group', ratePlanId: null, ratePlanName: null };
    }
  }
  const { rows } = await db.query<RatePlanRow>(
    `SELECT id, name, station_type, station_id, starts_at::text, ends_at::text, days_mask, hourly_rate, priority
     FROM rate_plans WHERE is_active`,
  );
  const plan = pickRatePlan(rows, station);
  if (plan) return { rate: plan.hourly_rate, rateKind: 'standard', ratePlanId: plan.id, ratePlanName: plan.name };
  return { rate: station.hourly_rate, rateKind: 'standard', ratePlanId: null, ratePlanName: null };
}

export interface LimitInput {
  mode: SessionMode;
  minutes?: number;
  amount?: number;
  packageId?: number;
}

export interface LimitResult {
  plannedMinutes: number | null;
  fixedAmount: number | null;
  packageId: number | null;
  packageName: string | null;
}

/** Лимит сессии: сколько минут куплено и за какую цену */
export async function resolveLimit(db: Db, input: LimitInput, rate: number, stationType: string): Promise<LimitResult> {
  switch (input.mode) {
    case 'unlimited':
      return { plannedMinutes: null, fixedAmount: null, packageId: null, packageName: null };
    case 'time': {
      const m = input.minutes ?? 0;
      if (!Number.isInteger(m) || m < 5 || m > 24 * 60) {
        throw new HttpError(400, 'Укажите время от 5 минут до 24 часов', 'VALIDATION', 'minutes');
      }
      return { plannedMinutes: m, fixedAmount: calcAmount(m, rate), packageId: null, packageName: null };
    }
    case 'amount': {
      const a = input.amount ?? 0;
      if (!Number.isInteger(a) || a <= 0) throw new HttpError(400, 'Укажите сумму', 'VALIDATION', 'amount');
      if (rate <= 0) throw new HttpError(400, 'У точки нулевой тариф — режим «по сумме» недоступен');
      const m = minutesForAmount(a, rate);
      if (m < 1) throw new HttpError(400, 'Сумма меньше стоимости минуты', 'VALIDATION', 'amount');
      return { plannedMinutes: m, fixedAmount: a, packageId: null, packageName: null };
    }
    case 'package': {
      if (!input.packageId) throw new HttpError(400, 'Выберите пакет', 'VALIDATION', 'packageId');
      const { rows } = await db.query(
        `SELECT id, name, station_type, kind, minutes, until_time::text, price,
                available_from::text, available_to::text, is_active
         FROM packages WHERE id = $1`,
        [input.packageId],
      );
      const p = rows[0];
      if (!p || !p.is_active) throw new HttpError(400, 'Пакет не найден', 'VALIDATION', 'packageId');
      if (p.station_type && p.station_type !== stationType) {
        throw new HttpError(400, 'Пакет не подходит для этой точки', 'VALIDATION', 'packageId');
      }
      if (p.available_from && p.available_to) {
        const now = clubLocalNow().minutesOfDay;
        if (!inWindow(now, timeToMinutes(p.available_from), timeToMinutes(p.available_to))) {
          throw new HttpError(400, `Пакет «${p.name}» сейчас недоступен`, 'VALIDATION', 'packageId');
        }
      }
      const planned = p.kind === 'until' ? minutesUntil(p.until_time) : Number(p.minutes);
      if (!planned || planned < 1) throw new HttpError(400, 'У пакета не задана длительность');
      return { plannedMinutes: planned, fixedAmount: p.price, packageId: p.id, packageName: p.name };
    }
  }
}
