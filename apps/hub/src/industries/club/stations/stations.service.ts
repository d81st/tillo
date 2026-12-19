import { pool, query } from '../../../db/pool.js';
import { HttpError } from '../../../middleware/errors.js';
import { audit } from '../../../core/lib/audit.js';
import { num } from '../../../core/lib/db.js';
import { SESSION_COLS, activeSessionView, liveNumbers, type SessionRowDb } from '../sessions/index.js';
import type { BulkStationsInput, StationInput } from './stations.schema.js';

/** Точки с живым состоянием: активная сессия, бар, предоплата, простой */
/** Точку с ожидаемыми бронями не выключить и не удалить — иначе клиенты придут к пустому месту */
async function assertNoPendingBookings(stationId: number) {
  const b = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM bookings WHERE station_id = $1 AND status = 'booked'`, [stationId]);
  if (b.rows[0].n > 0) {
    throw new HttpError(409, `На точку есть брони: ${b.rows[0].n}. Перенесите их на другую точку или отмените`, 'HAS_BOOKINGS', 'isActive');
  }
}

/**
 * Для шапки и сигнала «время вышло»: только занятость.
 * Без бара, оплат и простоя — полный список точек для этого не нужен.
 */
export async function stationPulse() {
  const { rows } = await query<{
    id: number;
    name: string;
    sid: number | null;
    started_at: Date | null;
    paused_at: Date | null;
    paused_seconds: number | null;
    mode: SessionRowDb['mode'] | null;
    hourly_rate: number | null;
    planned_minutes: number | null;
    fixed_amount: number | null;
  }>(
    `SELECT s.id, s.name,
            a.id AS sid, a.started_at, a.paused_at, a.paused_seconds, a.mode,
            a.hourly_rate, a.planned_minutes, a.fixed_amount
     FROM stations s
     LEFT JOIN sessions a ON a.station_id = s.id AND a.status = 'active'
     WHERE s.is_active`,
  );
  const now = new Date();
  let busy = 0;
  let timeUp = 0;
  let paused = 0;
  const timeUpSessions: Array<{ sessionId: number; stationId: number; stationName: string }> = [];
  for (const r of rows) {
    if (!r.sid || !r.started_at || !r.mode) continue;
    busy++;
    if (r.paused_at) paused++;
    const live = liveNumbers(
      {
        started_at: r.started_at,
        paused_seconds: r.paused_seconds ?? 0,
        paused_at: r.paused_at,
        mode: r.mode,
        hourly_rate: r.hourly_rate ?? 0,
        planned_minutes: r.planned_minutes,
        fixed_amount: r.fixed_amount,
      },
      now,
    );
    if (live.timeUp) {
      timeUp++;
      timeUpSessions.push({ sessionId: r.sid, stationId: r.id, stationName: r.name });
    }
  }
  return {
    stations: { total: rows.length, busy, timeUp, paused },
    timeUpSessions,
  };
}

export async function listStations() {
  const { rows } = await query(
    `SELECT s.id, s.name, s.zone, s.hourly_rate AS st_hourly_rate, s.group_enabled, s.group_rate,
            s.is_active, s.sort_order, s.icon, s.specs,
            ${SESSION_COLS.replace(/se\./g, 'a.').replace('a.id,', 'a.id AS sid,')},
            COALESCE(NULLIF(u.full_name, ''), u.username) AS opened_by_name,
            pk.name AS package_name, c.name AS customer_display, c.phone AS customer_phone,
            c.default_discount_pct AS customer_discount_pct,
            COALESCE(bar.total, 0) AS bar_total,
            COALESCE(paid.total, 0) AS paid_total,
            idle.last_end
     FROM stations s
     LEFT JOIN sessions a ON a.station_id = s.id AND a.status = 'active'
     LEFT JOIN users u ON u.id = a.opened_by
     LEFT JOIN packages pk ON pk.id = a.package_id
     LEFT JOIN customers c ON c.id = a.customer_id
     -- Каждый подзапрос возвращает одну строку на точку: суммы не размножаются
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(total), 0)::bigint AS total
       FROM sales
       WHERE ref_type = 'session' AND ref_id = a.id AND payment_method IS NULL AND deleted_at IS NULL
     ) bar ON TRUE
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(amount), 0)::bigint AS total
       FROM payments WHERE ref_type = 'session' AND ref_id = a.id AND voided_at IS NULL
     ) paid ON TRUE
     LEFT JOIN LATERAL (
       SELECT MAX(ended_at) AS last_end FROM sessions WHERE station_id = s.id AND status <> 'active'
     ) idle ON TRUE
     ORDER BY s.sort_order, s.id`,
  );
  const now = new Date();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    zone: r.zone,
    hourlyRate: r.st_hourly_rate,
    groupEnabled: r.group_enabled,
    groupRate: r.group_rate,
    isActive: r.is_active,
    sortOrder: r.sort_order,
    icon: r.icon || 'station',
    specs: r.specs ?? '',
    idleSince: r.started_at ? null : r.last_end,
    activeSession: r.started_at
      ? activeSessionView(
          { ...(r as SessionRowDb), id: r.sid, station_id: r.id },
          {
            station_name: r.name,
            station_zone: r.zone,
            opened_by_name: r.opened_by_name,
            package_name: r.package_name,
            customer_display: r.customer_display,
            customer_phone: r.customer_phone,
            customer_discount_pct: r.customer_discount_pct,
            bar_total: num(r.bar_total),
            paid_total: num(r.paid_total),
          },
          now,
        )
      : null,
  }));
}

export async function createStation(d: StationInput, userId: number) {
  const { rows } = await query(
    `INSERT INTO stations (name, zone, hourly_rate, group_enabled, group_rate, is_active, sort_order, icon, specs)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [d.name, d.zone, d.hourlyRate, d.groupEnabled, d.groupEnabled ? d.groupRate : null, d.isActive, d.sortOrder, d.icon, d.specs],
  );
  await audit(pool, userId, 'station.create', 'station', rows[0].id, null, d);
  return ({ id: rows[0].id });
}

/** Сразу несколько точек: «PS 1»…«PS 10». Имена, которые уже есть, не дублируем — говорим, какие заняты */
export async function createStations(d: BulkStationsInput, userId: number) {
  const names = Array.from({ length: d.count }, (_, i) => `${d.prefix} ${d.from + i}`);
  const taken = await query<{ name: string }>('SELECT name FROM stations WHERE lower(name) = ANY($1::text[])', [names.map((n) => n.toLowerCase())]);
  if (taken.rows.length) {
    const list = taken.rows.slice(0, 5).map((r) => r.name).join(', ');
    throw new HttpError(409, `Такие точки уже есть: ${list}${taken.rows.length > 5 ? '…' : ''} — начните с другого номера`, 'DUPLICATE', 'from');
  }
  const order = await query<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0)::int AS n FROM stations');
  const { rows } = await query<{ id: number }>(
    `INSERT INTO stations (name, zone, hourly_rate, icon, specs, sort_order)
     SELECT n, $2, $3, $4, $5, $6 + ord::int FROM unnest($1::text[]) WITH ORDINALITY AS t(n, ord)
     RETURNING id`,
    [names, d.zone, d.hourlyRate, d.icon, d.specs, order.rows[0].n],
  );
  await audit(pool, userId, 'station.bulk_create', 'station', rows[0]?.id ?? null, null, { ...d, names });
  return { ids: rows.map((r) => r.id), names };
}

/** Тариф идущих сессий зафиксирован на старте — изменение затронет только новые */
export async function updateStation(id: number, d: StationInput, userId: number) {
  const old = await query('SELECT name, zone, hourly_rate, group_rate, is_active FROM stations WHERE id = $1', [id]);
  if (!old.rows[0]) throw new HttpError(404, 'Точка не найдена');
  if (old.rows[0].is_active && !d.isActive) {
    const active = await query(`SELECT 1 FROM sessions WHERE station_id = $1 AND status = 'active'`, [id]);
    if (active.rowCount) throw new HttpError(400, 'Нельзя выключить точку с активной сессией — сначала закройте её', 'ACTIVE_SESSIONS', 'isActive');
    await assertNoPendingBookings(id);
  }
  await query(
    `UPDATE stations SET name = $1, zone = $2, hourly_rate = $3, group_enabled = $4,
            group_rate = $5, is_active = $6, sort_order = $7, icon = $8, specs = $9
     WHERE id = $10`,
    [d.name, d.zone, d.hourlyRate, d.groupEnabled, d.groupEnabled ? d.groupRate : null, d.isActive, d.sortOrder, d.icon, d.specs, id],
  );
  const o = old.rows[0];
  if (o.hourly_rate !== d.hourlyRate || o.group_rate !== (d.groupEnabled ? d.groupRate : null)) {
    // Тариф идущих сессий зафиксирован на старте — изменение затронет только новые сессии
      await audit(pool, userId, 'station.rate_change', 'station', id, { hourlyRate: o.hourly_rate, groupRate: o.group_rate }, { hourlyRate: d.hourlyRate, groupRate: d.groupRate });
  }
  return ({ ok: true });
}

/** Точку с историей не удаляем, а выключаем */
export async function removeStation(id: number, userId: number) {
  const active = await query(`SELECT 1 FROM sessions WHERE station_id = $1 AND status = 'active'`, [id]);
  if (active.rowCount) throw new HttpError(400, 'Нельзя удалить точку с активной сессией');
  await assertNoPendingBookings(id);

  // Если по точке есть история — не удаляем физически, а выключаем
  const hasHistory = await query(`SELECT 1 FROM sessions WHERE station_id = $1 LIMIT 1`, [id]);
  if (hasHistory.rowCount) {
    await query(`UPDATE stations SET is_active = FALSE WHERE id = $1`, [id]);
    await audit(pool, userId, 'station.deactivate', 'station', id);
    return ({ ok: true, deactivated: true });
  }
  const { rowCount } = await query(`DELETE FROM stations WHERE id = $1`, [id]);
  if (!rowCount) throw new HttpError(404, 'Точка не найдена');
  await audit(pool, userId, 'station.delete', 'station', id);
  return ({ ok: true, deactivated: false });
}
