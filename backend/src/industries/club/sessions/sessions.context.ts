import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../../../middleware/errors.js';
import type { Db } from '../../../core/lib/db.js';
import type { StationForRate } from './sessions.rates.js';
import {
  SESSION_COLS,
  activeSessionView,
  sessionBarTotal,
  sessionPaid,
  type SessionRowDb,
} from './sessions.service.js';

/** Владелец не ведёт сессии — запуск, оплату, паузу и остановку делают сотрудники смены */
export function notOwner(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role === 'owner') {
    next(new HttpError(403, 'Владелец не ведёт игры — это делают администратор и кассиры смены', 'OWNER_NO_SESSIONS'));
    return;
  }
  next();
}

export async function loadStation(db: Db, stationId: number, lock = false) {
  const { rows } = await db.query<StationForRate & { name: string; is_active: boolean }>(
    `SELECT id, name, zone, hourly_rate, group_enabled, group_rate, is_active FROM stations WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [stationId],
  );
  if (!rows[0]) throw new HttpError(404, 'Точка не найдена');
  if (!rows[0].is_active) throw new HttpError(400, 'Точка выключена');
  return rows[0];
}

/** Загрузка активной сессии с данными для ответа */
export async function loadActiveSessionView(db: Db, id: number) {
  const { rows } = await db.query(
    `SELECT ${SESSION_COLS}, st.name AS station_name, st.zone AS station_zone,
            COALESCE(NULLIF(u.full_name, ''), u.username) AS opened_by_name,
            pk.name AS package_name, c.name AS customer_display, c.phone AS customer_phone,
            c.default_discount_pct AS customer_discount_pct
     FROM sessions se
     JOIN stations st ON st.id = se.station_id
     LEFT JOIN users u ON u.id = se.opened_by
     LEFT JOIN packages pk ON pk.id = se.package_id
     LEFT JOIN customers c ON c.id = se.customer_id
     WHERE se.id = $1 AND se.status = 'active'`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Активная сессия не найдена', 'NOT_ACTIVE');
  const row = rows[0] as SessionRowDb & Record<string, unknown>;
  const [bar, paid] = await Promise.all([sessionBarTotal(db, id), sessionPaid(db, id)]);
  return activeSessionView(
    row,
    {
      station_name: row.station_name as string,
      station_zone: row.station_zone as string,
      opened_by_name: row.opened_by_name as string,
      package_name: row.package_name as string | null,
      customer_display: row.customer_display as string | null,
      customer_phone: row.customer_phone as string | null,
      customer_discount_pct: row.customer_discount_pct as number | null,
      bar_total: bar,
      paid_total: paid,
    },
    new Date(),
  );
}

export async function lockActive(db: Db, id: number): Promise<SessionRowDb> {
  const { rows } = await db.query<SessionRowDb>(
    `SELECT ${SESSION_COLS} FROM sessions se WHERE se.id = $1 AND se.status = 'active' FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Активная сессия не найдена', 'NOT_ACTIVE');
  return rows[0];
}
