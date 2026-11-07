import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { num } from '../../lib/db.js';
import { SESSION_COLS, activeSessionView, liveNumbers, type SessionRowDb } from '../sessions/service.js';

export const stationsRouter = Router();
stationsRouter.use(authRequired, requireModule('stations'));

/** Значки, из которых владелец выбирает вид точки; категорий у точек нет */
export const STATION_ICONS = ['station', 'gamepad', 'billiard', 'vr'] as const;

const stationSchema = z
  .object({
    name: z.string().trim().min(1, 'Укажите название').max(40, 'Название — до 40 символов'),
    zone: z.string().trim().max(30, 'Зона — до 30 символов').optional().default(''),
    hourlyRate: z.number().int().min(0, 'Тариф не может быть отрицательным'),
    groupEnabled: z.boolean().optional().default(false),
    groupRate: z.number().int().min(0).nullable().optional().default(null),
    isActive: z.boolean().optional().default(true),
    sortOrder: z.number().int().optional().default(0),
    icon: z.enum(STATION_ICONS).optional().default('station'),
  })
  .refine((s) => !s.groupEnabled || (s.groupRate !== null && s.groupRate > 0), {
    message: 'Для группового тарифа укажите цену при 3+ человек',
    path: ['groupRate'],
  });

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
            s.is_active, s.sort_order, s.icon,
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
       WHERE session_id = a.id AND payment_method IS NULL AND deleted_at IS NULL
     ) bar ON TRUE
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(amount), 0)::bigint AS total
       FROM payments WHERE session_id = a.id AND voided_at IS NULL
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

stationsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await listStations());
  }),
);

stationsRouter.post(
  '/',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const d = parseBody(stationSchema, req.body);
    const { rows } = await query(
      `INSERT INTO stations (name, zone, hourly_rate, group_enabled, group_rate, is_active, sort_order, icon)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [d.name, d.zone, d.hourlyRate, d.groupEnabled, d.groupEnabled ? d.groupRate : null, d.isActive, d.sortOrder, d.icon],
    );
    await audit(pool, req.user!.id, 'station.create', 'station', rows[0].id, null, d);
    res.status(201).json({ id: rows[0].id });
  }),
);

stationsRouter.put(
  '/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const d = parseBody(stationSchema, req.body);
    const old = await query('SELECT name, zone, hourly_rate, group_rate, is_active FROM stations WHERE id = $1', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Точка не найдена');
    if (old.rows[0].is_active && !d.isActive) {
      const active = await query(`SELECT 1 FROM sessions WHERE station_id = $1 AND status = 'active'`, [id]);
      if (active.rowCount) throw new HttpError(400, 'Нельзя выключить точку с активной сессией — сначала закройте её', 'ACTIVE_SESSIONS', 'isActive');
      await assertNoPendingBookings(id);
    }
    await query(
      `UPDATE stations SET name = $1, zone = $2, hourly_rate = $3, group_enabled = $4,
              group_rate = $5, is_active = $6, sort_order = $7, icon = $8
       WHERE id = $9`,
      [d.name, d.zone, d.hourlyRate, d.groupEnabled, d.groupEnabled ? d.groupRate : null, d.isActive, d.sortOrder, d.icon, id],
    );
    const o = old.rows[0];
    if (o.hourly_rate !== d.hourlyRate || o.group_rate !== (d.groupEnabled ? d.groupRate : null)) {
      // Тариф идущих сессий зафиксирован на старте — изменение затронет только новые сессии
        await audit(pool, req.user!.id, 'station.rate_change', 'station', id, { hourlyRate: o.hourly_rate, groupRate: o.group_rate }, { hourlyRate: d.hourlyRate, groupRate: d.groupRate });
    }
    res.json({ ok: true });
  }),
);

stationsRouter.delete(
  '/:id(\\d+)',
  requirePerm('stations.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const active = await query(`SELECT 1 FROM sessions WHERE station_id = $1 AND status = 'active'`, [id]);
    if (active.rowCount) throw new HttpError(400, 'Нельзя удалить точку с активной сессией');
    await assertNoPendingBookings(id);

    // Если по точке есть история — не удаляем физически, а выключаем
    const hasHistory = await query(`SELECT 1 FROM sessions WHERE station_id = $1 LIMIT 1`, [id]);
    if (hasHistory.rowCount) {
      await query(`UPDATE stations SET is_active = FALSE WHERE id = $1`, [id]);
      await audit(pool, req.user!.id, 'station.deactivate', 'station', id);
      res.json({ ok: true, deactivated: true });
      return;
    }
    const { rowCount } = await query(`DELETE FROM stations WHERE id = $1`, [id]);
    if (!rowCount) throw new HttpError(404, 'Точка не найдена');
    await audit(pool, req.user!.id, 'station.delete', 'station', id);
    res.json({ ok: true, deactivated: false });
  }),
);
