import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { withTx, type Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { resolveLimit, resolveRate } from '../../lib/rates.js';
import { resolveCustomer } from '../../lib/customers.js';
import { settle, settlementSchema } from '../../lib/settlement.js';
import { normalizePhone } from '../../lib/phone.js';
import { assertNoBookingConflict, clubTime } from '../../lib/bookings.js';
import { getSettings } from '../../lib/settings.js';
import { loadActiveSessionView, loadStation } from './context.js';

export const startRouter = Router();

const limitSchema = z.object({
  mode: z.enum(['unlimited', 'time', 'amount', 'package']).default('unlimited'),
  minutes: z.number().int().optional(),
  amount: z.number().int().optional(),
  packageId: z.number().int().optional(),
});

const startSchema = limitSchema.extend({
  stationId: z.number().int(),
  playersCount: z.number().int().min(1).max(20).optional(),
  rateKind: z.enum(['standard', 'group']).optional(),
  customerId: z.number().int().positive().optional(),
  customerName: z.string().trim().max(100).optional(),
  customerPhone: z.string().max(30).optional(),
  note: z.string().max(300).optional().default(''),
  prepay: settlementSchema.optional(),
  /** Предоплата частью: внесли сколько смогли (наличными или картой), остаток — при закрытии */
  prepayPartial: z.boolean().optional(),
  /** Старт по брони: клиент пришёл — бронь становится этой сессией */
  bookingId: z.number().int().positive().optional(),
  /**
   * Старт с опозданием: клиенты уже играют столько минут. Время начала считает сервер (сейчас − N),
   * N ограничено настройкой клуба и тем, когда точка освободилась и открылась смена; причина обязательна.
   */
  lateMinutes: z.number().int().min(0).max(120).optional().default(0),
  lateReason: z.string().trim().max(200).optional().default(''),
});

/**
 * Старт с опозданием: когда на самом деле начали играть (сейчас − late минут) — только если это не задевает
 * чужое время. Нельзя раньше, чем точка освободилась (закрытая, отменённая или перенесённая сессия — иначе
 * одно и то же время оплатят дважды), раньше открытия смены (деньги попали бы не в ту смену)
 * и дальше, чем разрешил клуб.
 */
async function lateStartAt(db: Db, stationId: number, late: number, shiftId: number | null): Promise<Date> {
  const max = (await getSettings(db)).lateStartMaxMin;
  if (max === 0) throw new HttpError(403, 'Старт с опозданием в клубе выключен', 'LATE_START_OFF', 'lateMinutes');
  if (late > max) throw new HttpError(403, `Опоздание — не больше ${max} мин (так настроил клуб)`, 'LATE_TOO_LONG', 'lateMinutes');
  const { rows } = await db.query<{ start_at: Date; busy_until: Date | null; shift_opened: Date | null }>(
    `SELECT now() - make_interval(mins => $2) AS start_at,
            GREATEST(
              (SELECT MAX(ended_at) FROM sessions WHERE station_id = $1 AND status <> 'active'),
              (SELECT MAX(created_at) FROM audit_log WHERE action = 'session.move' AND (old_value->>'stationId')::int = $1)
            ) AS busy_until,
            (SELECT opened_at FROM shifts WHERE id = $3) AS shift_opened`,
    [stationId, late, shiftId],
  );
  const r = rows[0];
  const startAt = new Date(r.start_at);
  const minutesSince = (d: Date) => Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 60000));
  if (r.busy_until && startAt < new Date(r.busy_until)) {
    throw new HttpError(
      409,
      `Точка освободилась в ${clubTime(r.busy_until)} — опоздание не больше ${minutesSince(r.busy_until)} мин`,
      'LATE_OVERLAP',
      'lateMinutes',
    );
  }
  if (r.shift_opened && startAt < new Date(r.shift_opened)) {
    throw new HttpError(
      409,
      `Смена открыта в ${clubTime(r.shift_opened)} — опоздание не больше ${minutesSince(r.shift_opened)} мин`,
      'LATE_BEFORE_SHIFT',
      'lateMinutes',
    );
  }
  return startAt;
}

// Предпросчёт при выборе лимита: «2 часа = 60 000 сум, до 13:22» / «15 000 сум = 30 минут»
startRouter.post(
  '/quote',
  asyncHandler(async (req, res) => {
    const b = parseBody(
      limitSchema.extend({
        stationId: z.number().int(),
        playersCount: z.number().int().min(1).max(20).optional(),
        rateKind: z.enum(['standard', 'group']).optional(),
        lateMinutes: z.number().int().min(0).max(120).optional().default(0),
      }),
      req.body,
    );
    const station = await loadStation(pool, b.stationId);
    const db = pool;
    // Предпросмотр: при опоздании конец и тариф — от фактического начала игры (проверки — при старте)
    const at = new Date(Date.now() - b.lateMinutes * 60_000);
    const rate = await resolveRate(db, station, b.rateKind, b.playersCount ?? (station.group_enabled ? 1 : undefined), at);
    const limit = await resolveLimit(db, b, rate.rate, station.zone, at);
    const now = at.getTime();
    res.json({
      hourlyRate: rate.rate,
      rateKind: rate.rateKind,
      ratePlanName: rate.ratePlanName,
      plannedMinutes: limit.plannedMinutes,
      fixedAmount: limit.fixedAmount,
      packageName: limit.packageName,
      endsAt: limit.plannedMinutes !== null ? new Date(now + limit.plannedMinutes * 60000) : null,
    });
  }),
);

// Старт сессии на точке
startRouter.post(
  '/start',
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const b = parseBody(startSchema, req.body, 'Укажите точку');
    const user = req.user!;
    if (b.prepayPartial) {
      const part = (b.prepay?.payments ?? []).reduce((sum, x) => sum + x.amount, 0);
      if (b.prepay?.debt) throw new HttpError(400, 'Часть предоплаты — только наличными или картой', 'VALIDATION', 'prepay');
      if (part <= 0) throw new HttpError(400, 'Укажите, сколько клиент вносит сейчас', 'VALIDATION', 'prepay');
    }

    const late = b.lateMinutes;
    if (late > 0 && b.lateReason.length < 3) {
      throw new HttpError(400, 'Укажите, почему время включено с опозданием — минимум 3 символа', 'VALIDATION', 'lateReason');
    }

    const id = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const station = await loadStation(client, b.stationId);
      const startAt = late > 0 ? await lateStartAt(client, b.stationId, late, shift.id) : null;
      const rate = await resolveRate(client, station, b.rateKind, b.playersCount, startAt ?? undefined);
      const limit = await resolveLimit(client, b, rate.rate, station.zone, startAt ?? undefined);
      if (late > 0 && limit.plannedMinutes !== null && late >= limit.plannedMinutes) {
        throw new HttpError(
          400,
          `Клиенты уже наиграли ${late} мин — это всё купленное время. Возьмите больше времени или «без лимита»`,
          'VALIDATION',
          'lateMinutes',
        );
      }

      // Старт по брони: та же точка, бронь ещё ждёт клиента
      let booking: { id: number; customer_id: number } | null = null;
      if (b.bookingId) {
        const bk = await client.query<{ id: number; station_id: number; status: string; customer_id: number }>(
          'SELECT id, station_id, status, customer_id FROM bookings WHERE id = $1 FOR UPDATE',
          [b.bookingId],
        );
        const row = bk.rows[0];
        if (!row) throw new HttpError(404, 'Бронь не найдена', 'NOT_FOUND', 'bookingId');
        if (row.status !== 'booked') throw new HttpError(409, 'Бронь уже закрыта', 'BOOKING_CLOSED', 'bookingId');
        if (row.station_id !== b.stationId) throw new HttpError(400, 'Бронь на другую точку', 'VALIDATION', 'bookingId');
        booking = row;
      }
      // Чужая бронь на этой точке не должна сорваться (своя — та, по которой пришли)
      // При опоздании до брони остаётся только недоигранное время
      await assertNoBookingConflict(client, b.stationId, limit.plannedMinutes === null ? null : limit.plannedMinutes - late, {
        exceptBookingId: booking?.id,
      });

      // Клиент: из справочника, либо новый (если есть телефон), либо просто имя
      let customerId: number | null = booking?.customer_id ?? null;
      let customerName = (b.customerName ?? '').trim();
      if (b.customerId) {
        customerId = await resolveCustomer(client, { customerId: b.customerId });
      } else if (b.customerPhone && normalizePhone(b.customerPhone, 'customerPhone')) {
        customerId = await resolveCustomer(client, { customerName, phone: b.customerPhone });
      }
      if (customerId) {
        const c = await client.query<{ name: string }>('SELECT name FROM customers WHERE id = $1', [customerId]);
        customerName = c.rows[0]?.name ?? customerName;
      }

      let sessionId: number;
      try {
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO sessions (station_id, hourly_rate, opened_by, players_count, rate_kind, shift_id,
                                 mode, planned_minutes, fixed_amount, package_id, rate_plan_id,
                                 customer_id, customer_name, note, started_at, late_minutes, late_reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, COALESCE($15::timestamptz, now()), $16, $17)
           RETURNING id`,
          [
            b.stationId,
            rate.rate,
            user.id,
            b.playersCount ?? null,
            rate.rateKind,
            shift.id,
            b.mode,
            limit.plannedMinutes,
            limit.fixedAmount,
            limit.packageId,
            rate.ratePlanId,
            customerId,
            customerName,
            b.note,
            startAt,
            late,
            late > 0 ? b.lateReason : '',
          ],
        );
        sessionId = rows[0].id;
      } catch (err: unknown) {
        if ((err as { code?: string }).code === '23505') {
          throw new HttpError(409, 'На этой точке уже идёт сессия', 'STATION_BUSY');
        }
        throw err;
      }
      if (late > 0) {
        await audit(client, user.id, 'session.late_start', 'session', sessionId, null, { stationId: b.stationId, lateMinutes: late, startedAt: startAt }, b.lateReason);
      }
      if (booking) {
        await client.query(
          `UPDATE bookings SET status = 'arrived', session_id = $1, closed_at = now(), closed_by = $2, updated_at = now() WHERE id = $3`,
          [sessionId, user.id, booking.id],
        );
        await audit(client, user.id, 'booking.arrive', 'booking', booking.id, null, { sessionId });
      }

      // Предоплата купленного лимита: наличные / карта / в долг
      if (b.prepay && (b.prepay.payments.length > 0 || b.prepay.debt)) {
        if (limit.fixedAmount === null) {
          throw new HttpError(400, 'Предоплата возможна только для сессии с лимитом', 'VALIDATION', 'prepay');
        }
        // Частично: принимаем ровно внесённое (без долга), остальное клиент доплатит при закрытии
        let due = limit.fixedAmount;
        if (b.prepayPartial) {
          const part = b.prepay.payments.reduce((sum, x) => sum + x.amount, 0);
          if (part > limit.fixedAmount) throw new HttpError(400, 'Предоплата больше стоимости времени', 'VALIDATION', 'prepay');
          due = part;
        }
        const r = await settle(client, {
          due,
          settlement: b.prepay,
          source: 'session',
          kind: 'prepaid',
          sessionId,
          user,
          shiftId: shift.id,
          debtReason: `Предоплата: ${station.name}`,
        });
        if (r.debtAmount > 0) {
          await client.query(
            `UPDATE sessions SET debt_amount = debt_amount + $1, customer_id = COALESCE(customer_id, $2) WHERE id = $3`,
            [r.debtAmount, r.customerId, sessionId],
          );
        }
      }
      return sessionId;
    });

    res.status(201).json(await loadActiveSessionView(pool, id));
  }),
);
