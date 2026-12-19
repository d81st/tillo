import { HttpError } from '../../../middleware/errors.js';
import { calcAmount, minutesForAmount, type SessionMode } from './index.js';
import { businessLocalNow, inWindow, minutesUntil, timeToMinutes } from '../../../core/lib/clock.js';
import type { Db } from '../../../core/lib/db.js';

export interface StationForRate {
  id: number;
  zone: string;
  hourly_rate: number;
  group_enabled: boolean;
  group_rate: number | null;
}

export interface RatePlanRow {
  id: number;
  name: string;
  zone: string | null;
  station_id: number | null;
  starts_at: string;
  ends_at: string;
  days_mask: number;
  hourly_rate: number;
  priority: number;
}

/** Выбор тарифного плана на момент старта; конкретная точка важнее зоны, затем приоритет */
export function pickRatePlan(plans: RatePlanRow[], station: StationForRate, at: Date = new Date()): RatePlanRow | null {
  const { minutesOfDay, dow } = businessLocalNow(at);
  const fits = plans.filter(
    (p) =>
      (p.station_id === station.id || (p.station_id === null && (!p.zone || p.zone === station.zone))) &&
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
  /** Момент начала игры (при старте с опозданием — раньше «сейчас»): по нему выбирается тарифный план */
  at: Date = new Date(),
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
    `SELECT id, name, zone, station_id, starts_at::text, ends_at::text, days_mask, hourly_rate, priority
     FROM rate_plans WHERE is_active`,
  );
  const plan = pickRatePlan(rows, station, at);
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
export async function resolveLimit(db: Db, input: LimitInput, rate: number, stationZone: string, at: Date = new Date()): Promise<LimitResult> {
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
        `SELECT id, name, zone, kind, minutes, until_time::text, price,
                available_from::text, available_to::text, is_active
         FROM packages WHERE id = $1`,
        [input.packageId],
      );
      const p = rows[0];
      if (!p || !p.is_active) throw new HttpError(400, 'Пакет не найден', 'VALIDATION', 'packageId');
      if (p.zone && p.zone !== stationZone) {
        throw new HttpError(400, 'Пакет не подходит для этой точки', 'VALIDATION', 'packageId');
      }
      if (p.available_from && p.available_to) {
        const now = businessLocalNow().minutesOfDay;
        if (!inWindow(now, timeToMinutes(p.available_from), timeToMinutes(p.available_to))) {
          throw new HttpError(400, `Пакет «${p.name}» сейчас недоступен`, 'VALIDATION', 'packageId');
        }
      }
      // «До 08:00» — считаем от фактического начала игры, чтобы конец остался в 08:00
      const planned = p.kind === 'until' ? minutesUntil(p.until_time, at) : Number(p.minutes);
      if (!planned || planned < 1) throw new HttpError(400, 'У пакета не задана длительность');
      return { plannedMinutes: planned, fixedAmount: p.price, packageId: p.id, packageName: p.name };
    }
  }
}
