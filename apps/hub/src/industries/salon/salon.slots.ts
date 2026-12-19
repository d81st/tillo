import { config } from '../../config.js';
import type { Db } from '../../core/lib/db.js';
import { businessLocalNow, timeToMinutes } from '../../core/lib/clock.js';
import { getSettings } from '../../core/lib/settings.js';

/**
 * График мастеров и свободное время для записи.
 * Рабочее окно мастера на дату: исключение на эту дату (выходной или другие часы) →
 * график на день недели → часы работы салона (если графика у мастера нет).
 * Занято: записи (booked) и клиент, который сейчас у мастера.
 */

export interface WorkWindow {
  start: number; // минуты от полуночи
  end: number;
}

export interface MasterDay {
  id: number;
  name: string;
  /** null — не работает в этот день */
  window: WorkWindow | null;
  /** Почему такое окно: свой график, исключение на дату или часы салона */
  basis: 'schedule' | 'day_off' | 'salon';
  note: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s);

/** 1 — понедельник … 7 — воскресенье */
export function dowOf(date: string): number {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export const minutesToTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Часы салона одним окном; закрытие «после полуночи» — до конца дня */
function salonWindow(openTime: string, closeTime: string): WorkWindow {
  const start = timeToMinutes(openTime);
  let end = timeToMinutes(closeTime);
  if (end <= start) end = 24 * 60;
  return { start, end };
}

/** Окна мастеров на дату (все активные мастера или один) */
export async function mastersOnDate(db: Db, date: string, masterId?: number): Promise<MasterDay[]> {
  const settings = await getSettings(db);
  const salon = salonWindow(settings.openTime, settings.closeTime);
  const { rows } = await db.query<{
    id: number;
    name: string;
    has_schedule: boolean;
    s_start: string | null;
    s_end: string | null;
    off_id: number | null;
    o_start: string | null;
    o_end: string | null;
    note: string | null;
  }>(
    `SELECT u.id, COALESCE(NULLIF(u.full_name, ''), u.username) AS name,
            EXISTS (SELECT 1 FROM master_schedules s WHERE s.user_id = u.id) AS has_schedule,
            to_char(ms.start_time, 'HH24:MI') AS s_start, to_char(ms.end_time, 'HH24:MI') AS s_end,
            o.id AS off_id, to_char(o.start_time, 'HH24:MI') AS o_start, to_char(o.end_time, 'HH24:MI') AS o_end, o.note
     FROM users u
     LEFT JOIN master_schedules ms ON ms.user_id = u.id AND ms.dow = $2
     LEFT JOIN master_day_offs o ON o.user_id = u.id AND o.day = $1::date
     WHERE u.is_active AND (u.is_master OR u.role = 'master') AND ($3::int IS NULL OR u.id = $3)
     ORDER BY name`,
    [date, dowOf(date), masterId ?? null],
  );
  return rows.map((r) => {
    if (r.off_id !== null) {
      return {
        id: r.id,
        name: r.name,
        window: r.o_start && r.o_end ? { start: timeToMinutes(r.o_start), end: timeToMinutes(r.o_end) } : null,
        basis: 'day_off' as const,
        note: r.note ?? '',
      };
    }
    if (r.has_schedule) {
      return {
        id: r.id,
        name: r.name,
        window: r.s_start && r.s_end ? { start: timeToMinutes(r.s_start), end: timeToMinutes(r.s_end) } : null,
        basis: 'schedule' as const,
        note: '',
      };
    }
    return { id: r.id, name: r.name, window: salon, basis: 'salon' as const, note: '' };
  });
}

/** Начало дня клуба (полночь по часовому поясу клуба) */
export async function dayStart(db: Db, date: string): Promise<Date> {
  const { rows } = await db.query<{ t: Date }>(`SELECT ($1::date::timestamp AT TIME ZONE $2) AS t`, [date, config.businessTimezone]);
  return new Date(rows[0].t);
}

export interface Slot {
  time: string;
  startsAt: string;
  /** Кто из мастеров свободен в это время */
  masterIds: number[];
}

/**
 * Свободное время на дату для услуги длительностью durationMin.
 * Шаг — 15 минут; сегодня — не раньше чем через leadMin минут от текущего времени.
 */
export async function freeSlots(
  db: Db,
  opts: { date: string; durationMin: number; masterId?: number; stepMin?: number; leadMin?: number; excludeVisitId?: number },
): Promise<Slot[]> {
  const step = opts.stepMin ?? 15;
  const masters = (await mastersOnDate(db, opts.date, opts.masterId)).filter((m) => m.window);
  if (!masters.length) return [];
  const start = await dayStart(db, opts.date);
  const dayEnd = new Date(start.getTime() + 24 * 3600_000);
  const { rows } = await db.query<{ master_id: number; f: Date; t: Date }>(
    `SELECT v.master_id,
            COALESCE(v.started_at, v.starts_at) AS f,
            CASE WHEN v.status = 'in_service'
                 THEN GREATEST(now() + interval '10 minutes',
                               COALESCE(v.ends_at, v.started_at + make_interval(mins => GREATEST(15,
                                 (SELECT COALESCE(SUM(i.duration_min * i.qty), 0) FROM visit_items i WHERE i.visit_id = v.id)::int))))
                 ELSE v.ends_at END AS t
     FROM visits v
     WHERE v.master_id = ANY($1::int[]) AND v.status IN ('booked', 'in_service')
       AND ($4::int IS NULL OR v.id <> $4)
       AND COALESCE(v.started_at, v.starts_at) < $3 AND
           (v.status = 'in_service' OR v.ends_at > $2)`,
    [masters.map((m) => m.id), start, dayEnd, opts.excludeVisitId ?? null],
  );
  const busy = new Map<number, Array<[number, number]>>();
  for (const r of rows) {
    const list = busy.get(r.master_id) ?? [];
    list.push([new Date(r.f).getTime(), new Date(r.t).getTime()]);
    busy.set(r.master_id, list);
  }
  const local = businessLocalNow();
  const minStart = local.date === opts.date ? local.minutesOfDay + (opts.leadMin ?? 30) : local.date > opts.date ? Infinity : 0;
  const slots = new Map<number, number[]>();
  for (const m of masters) {
    const w = m.window!;
    const first = Math.ceil(Math.max(w.start, minStart) / step) * step;
    for (let t = first; t + opts.durationMin <= w.end; t += step) {
      const f = start.getTime() + t * 60_000;
      const to = f + opts.durationMin * 60_000;
      if ((busy.get(m.id) ?? []).some(([bf, bt]) => f < bt && to > bf)) continue;
      const list = slots.get(t) ?? [];
      list.push(m.id);
      slots.set(t, list);
    }
  }
  return [...slots.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, ids]) => ({ time: minutesToTime(t), startsAt: new Date(start.getTime() + t * 60_000).toISOString(), masterIds: ids }));
}

/** Попадает ли запись [from, to) в рабочее окно мастера этого дня (для предупреждения кассиру) */
export async function outsideSchedule(db: Db, masterId: number, from: Date, to: Date): Promise<string | null> {
  const date = businessLocalNow(from).date;
  const [m] = await mastersOnDate(db, date, masterId);
  if (!m) return null;
  if (!m.window) return m.basis === 'day_off' ? `У мастера выходной${m.note ? ` (${m.note})` : ''}` : 'У мастера выходной по графику';
  const start = await dayStart(db, date);
  const f = (from.getTime() - start.getTime()) / 60_000;
  const t = (to.getTime() - start.getTime()) / 60_000;
  if (f < m.window.start || t > m.window.end) return `Мастер работает с ${minutesToTime(m.window.start)} до ${minutesToTime(m.window.end)}`;
  return null;
}
