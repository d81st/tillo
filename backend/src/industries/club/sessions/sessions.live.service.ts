import { z } from 'zod';
import { pool } from '../../../db/pool.js';
import { HttpError } from '../../../middleware/errors.js';
import { withTx } from '../../../core/lib/db.js';
import { audit } from '../../../core/lib/audit.js';
import { resolveCustomer } from '../../../core/lib/customers.js';
import { normalizePhone } from '../../../core/lib/phone.js';
import { assertNoBookingConflict } from '../bookings/index.js';
import { calcAmount, calcBarTotal } from './sessions.billing.js';
import { liveNumbers, sessionBarSales } from './sessions.service.js';
import { loadActiveSessionView, loadStation, lockActive } from './sessions.context.js';
import { extendSessionSchema, unextendSessionSchema, moveSessionSchema, setSessionCustomerSchema } from './sessions.live.schema.js';

export async function getSession(id: number) {
  const view = await loadActiveSessionView(pool, id);
  const barSales = await sessionBarSales(pool, id);
  return ({ ...view, barSales, serverNow: new Date() });
}

export async function previewClose(id: number) {
  const view = await loadActiveSessionView(pool, id);
  const barSales = await sessionBarSales(pool, id);
  // Сумма бара — по чекам, а не по позициям: одна продажа из 3 позиций не утраивается
  const barAmount = calcBarTotal(barSales);
  return ({
    minutes: view.minutes,
    startedAt: view.startedAt,
    pausedSeconds: view.pausedSeconds,
    amount: view.timeAmount,
    mode: view.mode,
    plannedMinutes: view.plannedMinutes,
    packageName: view.packageName,
    earlyAmount: view.earlyAmount,
    hourlyRate: view.hourlyRate,
    barAmount,
    barItems: barSales.flatMap((s) => s.items),
    barSales,
    totalAmount: view.timeAmount + barAmount,
    paidAmount: view.paidAmount,
    debtAmount: view.debtAmount,
    remainingToPay: Math.max(0, view.timeAmount + barAmount - view.paidAmount - view.debtAmount),
    customerId: view.customerId,
    customerName: view.customerName,
    customerDiscountPct: view.customerDiscountPct,
    serverNow: new Date(),
  });
}

export async function pauseSession(id: number) {
  await withTx(async (client) => {
    const s = await lockActive(client, id);
    if (s.paused_at) throw new HttpError(409, 'Сессия уже на паузе');
    await client.query('UPDATE sessions SET paused_at = now() WHERE id = $1', [id]);
  });
  return (await loadActiveSessionView(pool, id));
}

export async function resumeSession(id: number) {
  await withTx(async (client) => {
    const s = await lockActive(client, id);
    if (!s.paused_at) throw new HttpError(409, 'Сессия не на паузе');
    await client.query(
      `UPDATE sessions
       SET paused_seconds = paused_seconds + GREATEST(0, EXTRACT(EPOCH FROM (now() - paused_at)))::int,
           paused_at = NULL
       WHERE id = $1`,
      [id],
    );
  });
  return (await loadActiveSessionView(pool, id));
}

export async function extendSession(id: number, minutes: z.infer<typeof extendSessionSchema>['minutes'], userId: number) {
  await withTx(async (client) => {
    const s = await lockActive(client, id);
    if (s.mode === 'unlimited' || s.planned_minutes === null || s.fixed_amount === null) {
      throw new HttpError(400, 'Сессия без лимита — продлевать не нужно');
    }
    // Продление не должно залезть на чужую бронь этой точки
    const left = liveNumbers(s, new Date()).remainingSeconds ?? 0;
    await assertNoBookingConflict(client, s.station_id, Math.ceil(Math.max(0, left) / 60) + minutes);
    const amount = calcAmount(minutes, s.hourly_rate);
    await client.query(
      `UPDATE sessions
       SET planned_minutes = planned_minutes + $1, fixed_amount = fixed_amount + $2,
           extended_minutes = extended_minutes + $1, extended_amount = extended_amount + $2
       WHERE id = $3`,
      [minutes, amount, id],
    );
    await audit(client, userId, 'session.extend', 'session', id, { plannedMinutes: s.planned_minutes }, { plannedMinutes: (s.planned_minutes ?? 0) + minutes, amount });
  });
  return (await loadActiveSessionView(pool, id));
}

export async function unextendSession(id: number, minutes: z.infer<typeof unextendSessionSchema>['minutes'], userId: number) {
  await withTx(async (client) => {
    const s = await lockActive(client, id);
    if (s.extended_minutes <= 0 || s.planned_minutes === null || s.fixed_amount === null) {
      throw new HttpError(400, 'У сессии нет продлений', 'NOTHING_TO_UNDO');
    }
    const cut = Math.min(minutes ?? s.extended_minutes, s.extended_minutes);
    const amount = cut === s.extended_minutes ? s.extended_amount : Math.min(s.extended_amount, calcAmount(cut, s.hourly_rate));
    await client.query(
      `UPDATE sessions
       SET planned_minutes = planned_minutes - $1, fixed_amount = GREATEST(0, fixed_amount - $2),
           extended_minutes = extended_minutes - $1, extended_amount = extended_amount - $2
       WHERE id = $3`,
      [cut, amount, id],
    );
    await audit(client, userId, 'session.unextend', 'session', id, { plannedMinutes: s.planned_minutes }, { plannedMinutes: s.planned_minutes - cut, amount: -amount });
  });
  return (await loadActiveSessionView(pool, id));
}

export async function moveSession(id: number, stationId: z.infer<typeof moveSessionSchema>['stationId'], userId: number) {
  await withTx(async (client) => {
    const s = await lockActive(client, id);
    if (s.station_id === stationId) throw new HttpError(400, 'Сессия уже на этой точке');
    const target = await loadStation(client, stationId, true);
    const busy = await client.query(`SELECT 1 FROM sessions WHERE station_id = $1 AND status = 'active'`, [stationId]);
    if (busy.rowCount) throw new HttpError(409, `«${target.name}» занята`, 'STATION_BUSY');
    // На новой точке может быть бронь: сессия должна закончиться до неё
    const rem = liveNumbers(s, new Date()).remainingSeconds;
    await assertNoBookingConflict(client, stationId, s.mode === 'unlimited' || rem === null ? null : Math.ceil(Math.max(0, rem) / 60), { field: 'stationId' });
    try {
      await client.query('UPDATE sessions SET station_id = $1 WHERE id = $2', [stationId, id]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new HttpError(409, `«${target.name}» занята`, 'STATION_BUSY');
      }
      throw err;
    }
    await audit(client, userId, 'session.move', 'session', id, { stationId: s.station_id }, { stationId });
  });
  return (await loadActiveSessionView(pool, id));
}

export async function setSessionCustomer(id: number, b: z.infer<typeof setSessionCustomerSchema>) {
  await withTx(async (client) => {
    await lockActive(client, id);
    let customerId: number | null = null;
    let name = (b.customerName ?? '').trim();
    if (b.customerId || (b.phone && normalizePhone(b.phone))) {
      customerId = await resolveCustomer(client, b);
      const c = await client.query<{ name: string }>('SELECT name FROM customers WHERE id = $1', [customerId]);
      name = c.rows[0]?.name ?? name;
    }
    await client.query('UPDATE sessions SET customer_id = $1, customer_name = $2 WHERE id = $3', [customerId, name, id]);
  });
  return (await loadActiveSessionView(pool, id));
}
