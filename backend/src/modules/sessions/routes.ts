import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireModule } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { likeContains } from '../../lib/like.js';
import { assertPerm, authRequired, can, isManager, requirePerm } from '../../middleware/auth.js';
import { withTx, num, setReason, type Db } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { resolveLimit, resolveRate, type StationForRate } from '../../lib/rates.js';
import { resolveCustomer } from '../../lib/customers.js';
import { methodLabel, settle, settlementSchema } from '../../lib/settlement.js';
import { normalizePhone } from '../../lib/phone.js';
import { todayInClubTz } from '../../lib/clock.js';
import { config } from '../../config.js';
import { assertNoBookingConflict, clubTime } from '../../lib/bookings.js';
import { getSettings } from '../../lib/settings.js';
import {
  calcAmount,
  calcBarTotal,
  calcEarlyCharge,
  calcMinutes,
  calcTimeCharge,
  calcTotalDue,
  discountFromPercent,
} from './billing.js';
import {
  SESSION_COLS,
  activeSessionView,
  liveNumbers,
  sessionBarSales,
  sessionBarTotal,
  sessionHistoryView,
  sessionPaid,
  type SessionRowDb,
} from './service.js';

export const sessionsRouter = Router();
sessionsRouter.use(authRequired, requireModule('stations'));

/** Владелец не ведёт сессии: ему доступна только аварийная остановка (закрытие с причиной) */
function notOwner(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role === 'owner') {
    next(new HttpError(403, 'Владелец только аварийно останавливает точку — остальное делают сотрудники смены', 'OWNER_EMERGENCY_ONLY'));
    return;
  }
  next();
}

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

async function loadStation(db: Db, stationId: number, lock = false) {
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

// Предпросчёт при выборе лимита: «2 часа = 60 000 сум, до 13:22» / «15 000 сум = 30 минут»
sessionsRouter.post(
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
sessionsRouter.post(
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

// Активная сессия целиком: таймер, суммы, чеки бара
sessionsRouter.get(
  '/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const view = await loadActiveSessionView(pool, id);
    const barSales = await sessionBarSales(pool, id);
    res.json({ ...view, barSales, serverNow: new Date() });
  }),
);

// Предпросмотр суммы без закрытия (для диалога оплаты)
sessionsRouter.get(
  '/:id(\\d+)/preview',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const view = await loadActiveSessionView(pool, id);
    const barSales = await sessionBarSales(pool, id);
    // Сумма бара — по чекам, а не по позициям: одна продажа из 3 позиций не утраивается
    const barAmount = calcBarTotal(barSales);
    res.json({
      minutes: view.minutes,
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
  }),
);

async function lockActive(db: Db, id: number): Promise<SessionRowDb> {
  const { rows } = await db.query<SessionRowDb>(
    `SELECT ${SESSION_COLS} FROM sessions se WHERE se.id = $1 AND se.status = 'active' FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Активная сессия не найдена', 'NOT_ACTIVE');
  return rows[0];
}

// Пауза: время на паузе не оплачивается
sessionsRouter.post(
  '/:id(\\d+)/pause',
  notOwner,
  requirePerm('session.start', 'session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    await withTx(async (client) => {
      const s = await lockActive(client, id);
      if (s.paused_at) throw new HttpError(409, 'Сессия уже на паузе');
      await client.query('UPDATE sessions SET paused_at = now() WHERE id = $1', [id]);
    });
    res.json(await loadActiveSessionView(pool, id));
  }),
);

sessionsRouter.post(
  '/:id(\\d+)/resume',
  notOwner,
  requirePerm('session.start', 'session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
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
    res.json(await loadActiveSessionView(pool, id));
  }),
);

// Продление лимита (+30 мин и т.п.): докупается блок по тарифу сессии
sessionsRouter.post(
  '/:id(\\d+)/extend',
  notOwner,
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { minutes } = parseBody(z.object({ minutes: z.number().int().min(5).max(600) }), req.body);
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
      await audit(client, req.user!.id, 'session.extend', 'session', id, { plannedMinutes: s.planned_minutes }, { plannedMinutes: (s.planned_minutes ?? 0) + minutes, amount });
    });
    res.json(await loadActiveSessionView(pool, id));
  }),
);

// Убрать продление (нажали «+30 минут» по ошибке): только добавленное продлениями, купленное при старте не трогаем
sessionsRouter.post(
  '/:id(\\d+)/unextend',
  notOwner,
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { minutes } = parseBody(z.object({ minutes: z.number().int().min(1).max(10000).optional() }), req.body);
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
      await audit(client, req.user!.id, 'session.unextend', 'session', id, { plannedMinutes: s.planned_minutes }, { plannedMinutes: s.planned_minutes - cut, amount: -amount });
    });
    res.json(await loadActiveSessionView(pool, id));
  }),
);

// Перенос на другую точку: вместе с привязанными продажами (они висят на сессии)
sessionsRouter.post(
  '/:id(\\d+)/move',
  notOwner,
  requirePerm('session.start'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { stationId } = parseBody(z.object({ stationId: z.number().int() }), req.body, 'Выберите точку');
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
      await audit(client, req.user!.id, 'session.move', 'session', id, { stationId: s.station_id }, { stationId });
    });
    res.json(await loadActiveSessionView(pool, id));
  }),
);

// Назначить клиента на ходу («Клиент — не указан» кликабелен)
sessionsRouter.post(
  '/:id(\\d+)/customer',
  notOwner,
  requirePerm('session.start', 'session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      z.object({
        customerId: z.number().int().positive().optional(),
        customerName: z.string().trim().max(100).optional(),
        phone: z.string().max(30).optional(),
      }),
      req.body,
    );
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
    res.json(await loadActiveSessionView(pool, id));
  }),
);

const closeSchema = z.object({
  settlement: settlementSchema.default({ payments: [] }),
  // Совместимость со старым клиентом: один способ оплаты на всю сумму
  paymentMethod: z.enum(['cash', 'card', 'transfer']).optional(),
  amountFinal: z.number().int().min(0).optional(), // ручная корректировка суммы за время (админ)
  discount: z
    .object({
      amount: z.number().int().min(0).optional(),
      percent: z.number().int().min(0).max(100).optional(),
      reason: z.string().trim().max(200).default(''),
    })
    .optional(),
  refundMethod: z.enum(['cash', 'card']).default('cash'),
  // Остаток после частей оплаты — этим способом (самый частый случай «всё наличными/картой»)
  payRest: z.enum(['cash', 'card']).optional(),
  // Момент, на который кассир показал счёт (serverNow из preview): минута, сменившаяся
  // пока клиент платит, не ломает оплату. Принимается, если не старше 10 минут.
  billAt: z.string().datetime({ offset: true }).optional(),
  note: z.string().max(500).optional().default(''),
  // Аварийная остановка владельцем: причина обязательна, попадает в аудит
  emergencyReason: z.string().trim().max(300).optional(),
  // Досрочно: купленный блок не доигран — время по факту по тарифу, не дороже блока
  early: z.boolean().optional(),
});

// Закрытие сессии с оплатой: сумма считается на сервере в одной транзакции
sessionsRouter.post(
  '/:id(\\d+)/close',
  requirePerm('session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(closeSchema, req.body, 'Укажите способ оплаты');
    const user = req.user!;

    if (b.amountFinal !== undefined && !isManager(user)) {
      throw new HttpError(403, 'Изменить сумму может только администратор', 'FORBIDDEN', 'amountFinal');
    }
    const emergency = user.role === 'owner';
    if (emergency && (b.emergencyReason ?? '').length < 3) {
      throw new HttpError(400, 'Укажите причину аварийной остановки', 'VALIDATION', 'emergencyReason');
    }
    if (emergency && !b.note) b.note = `Аварийная остановка: ${b.emergencyReason}`;

    const result = await withTx(async (client) => {
      const shift = await requireOpenShift(client);
      const s = await lockActive(client, id);
      let endedAt = new Date();
      if (b.billAt) {
        const t = new Date(b.billAt);
        const lag = endedAt.getTime() - t.getTime();
        if (lag >= 0 && lag <= 10 * 60 * 1000 && t.getTime() > new Date(s.started_at).getTime()) endedAt = t;
      }
      const pausedAt = s.paused_at ? new Date(s.paused_at) : null;
      const minutes = calcMinutes(new Date(s.started_at), endedAt, s.paused_seconds, pausedAt);
      const pausedTotal =
        s.paused_seconds + (pausedAt ? Math.max(0, Math.floor((endedAt.getTime() - pausedAt.getTime()) / 1000)) : 0);
      const charge = { mode: s.mode, minutes, hourlyRate: s.hourly_rate, plannedMinutes: s.planned_minutes, fixedAmount: s.fixed_amount };
      const fullAmount = calcTimeCharge(charge);
      // Досрочно — только пока купленное время не вышло; иначе обычный расчёт
      const earlyAmount = b.early ? calcEarlyCharge(charge) : null;
      const early = earlyAmount !== null;
      const timeAmount = earlyAmount ?? fullAmount;
      const timeFinal = b.amountFinal ?? timeAmount;

      // Бар: блокируем чеки сессии и суммируем только sales.total
      const barSales = await client.query<{ id: number; total: string }>(
        `SELECT id, total FROM sales
         WHERE session_id = $1 AND payment_method IS NULL AND deleted_at IS NULL
         FOR UPDATE`,
        [id],
      );
      const barAmount = calcBarTotal(barSales.rows);

      // Скидка: только с правом, в пределах лимита и с обязательной причиной
      const base = timeFinal + barAmount;
      let discount = 0;
      let discountReason = '';
      if (b.discount && ((b.discount.amount ?? 0) > 0 || (b.discount.percent ?? 0) > 0)) {
        assertPerm(user, 'discount.apply', 'Нет права давать скидку');
        discount = b.discount.percent ? discountFromPercent(base, b.discount.percent) : Math.min(base, b.discount.amount ?? 0);
        discountReason = b.discount.reason.trim();
        if (discountReason.length < 2) {
          throw new HttpError(400, 'Укажите причину скидки', 'VALIDATION', 'discountReason');
        }
        const pct = base > 0 ? (discount / base) * 100 : 0;
        if (pct > user.discountLimitPct + 1e-9) {
          throw new HttpError(403, `Ваш лимит скидки — ${user.discountLimitPct}%`, 'DISCOUNT_LIMIT', 'discount');
        }
      }
      const totalDue = calcTotalDue(timeFinal, barAmount, discount);

      const alreadyPaid = await sessionPaid(client, id);
      let debtTotal = num(s.debt_amount);
      const remaining = totalDue - alreadyPaid - debtTotal;

      // Старый клиент присылает только paymentMethod — оплачиваем им весь остаток
      let settlement = b.settlement;
      if (b.paymentMethod && settlement.payments.length === 0 && !settlement.debt && remaining > 0) {
        settlement = { payments: [{ method: b.paymentMethod === 'transfer' ? 'card' : b.paymentMethod, amount: remaining }] };
      }
      if (b.payRest && remaining > 0) {
        const parts = settlement.payments.reduce((sum, x) => sum + x.amount, 0);
        if (remaining - parts > 0) {
          settlement = { ...settlement, payments: [...settlement.payments, { method: b.payRest, amount: remaining - parts }] };
        }
      }

      let paidNow = 0;
      let refund = 0;
      let customerId = s.customer_id;
      if (remaining >= 0) {
        const r = await settle(client, {
          due: remaining,
          settlement,
          source: 'session',
          sessionId: id,
          user,
          shiftId: shift.id,
          debtReason: 'Сессия',
          at: endedAt,
        });
        paidNow = r.paid;
        debtTotal += r.debtAmount;
        customerId = customerId ?? r.customerId;
      } else {
        // Внесено больше, чем к оплате (скидка после предоплаты): сначала уменьшаем долг, затем возврат
        let excess = -remaining;
        if (debtTotal > 0) {
          const debts = await client.query<{ id: number; amount: string }>(
            `SELECT id, amount FROM debts WHERE session_id = $1 AND voided_at IS NULL ORDER BY id DESC FOR UPDATE`,
            [id],
          );
          await setReason(client, `Пересчёт сессии #${id}: скидка после предоплаты`);
          for (const d of debts.rows) {
            if (excess <= 0) break;
            const cut = Math.min(excess, num(d.amount));
            if (cut === num(d.amount)) await client.query('UPDATE debts SET voided_at = now() WHERE id = $1', [d.id]);
            else await client.query('UPDATE debts SET amount = amount - $1 WHERE id = $2', [cut, d.id]);
            excess -= cut;
            debtTotal -= cut;
          }
        }
        if (excess > 0) {
          refund = excess;
          await client.query(
            `INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, kind, session_id, note)
             VALUES ($1, $2, $3, $4, $5, 'session', 'refund', $6, 'Возврат клиенту')`,
            [endedAt, user.id, shift.id, b.refundMethod, -excess, id],
          );
        }
      }

      // Итоговый способ оплаты сессии — по всем её платежам и долгу
      const methods = await client.query<{ method: string; total: string }>(
        `SELECT method, SUM(amount)::bigint AS total FROM payments
         WHERE session_id = $1 AND voided_at IS NULL GROUP BY method`,
        [id],
      );
      const label = methodLabel(
        methods.rows.map((m) => ({ method: m.method === 'transfer' ? 'card' : m.method, amount: num(m.total) })),
        debtTotal,
      );

      await client.query(
        `UPDATE sessions
         SET status = 'closed', ended_at = $1, minutes = $2, amount = $3, amount_final = $4,
             payment_method = $5, note = CASE WHEN $6 = '' THEN note ELSE $6 END, closed_by = $7,
             bar_amount = $8, total_due = $9, discount_amount = $10, discount_reason = $11,
             debt_amount = $12, paused_seconds = $13, paused_at = NULL, customer_id = $14, early_finish = $16
         WHERE id = $15`,
        [
          endedAt,
          minutes,
          timeAmount,
          timeFinal,
          label,
          b.note,
          user.id,
          barAmount,
          totalDue,
          discount,
          discountReason,
          debtTotal,
          pausedTotal,
          customerId,
          id,
          early,
        ],
      );
      if (early) {
        await audit(client, user.id, 'session.early_finish', 'session', id, { amount: fullAmount, plannedMinutes: s.planned_minutes }, { amount: timeAmount, minutes });
      }
      if (barSales.rows.length) {
        await client.query(`UPDATE sales SET payment_method = $1, customer_id = COALESCE(customer_id, $2) WHERE id = ANY($3::int[])`, [
          label,
          customerId,
          barSales.rows.map((r) => r.id),
        ]);
      }
      if (b.amountFinal !== undefined && b.amountFinal !== timeAmount) {
        await audit(client, user.id, 'session.amount_override', 'session', id, { amount: timeAmount }, { amount: timeFinal }, b.note);
      }
      if (discount > 0) {
        await audit(client, user.id, 'session.discount', 'session', id, null, { discount, reason: discountReason });
      }
      if (emergency) {
        await audit(client, user.id, 'session.emergency_stop', 'session', id, null, { minutes, totalDue }, b.emergencyReason);
      }

      return {
        id,
        minutes,
        amount: timeAmount,
        amountFinal: timeFinal,
        barAmount,
        discount,
        discountReason,
        totalAmount: totalDue,
        prepaid: alreadyPaid,
        paidNow,
        debtAmount: debtTotal,
        refund,
        paymentMethod: label,
        endedAt,
      };
    });
    res.json(result);
  }),
);

// Отмена сессии (ошибочный старт): работник — в первые 5 минут, с правом session.void — всегда
sessionsRouter.post(
  '/:id(\\d+)/cancel',
  notOwner,
  requirePerm('session.start', 'session.void'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const user = req.user!;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : '';
    await withTx(async (client) => {
      const s = await lockActive(client, id);
      if (!can(user, 'session.void')) {
        const ageMs = Date.now() - new Date(s.started_at).getTime() - (s.late_minutes ?? 0) * 60_000;
        if (ageMs > 5 * 60 * 1000) {
          throw new HttpError(403, 'Отменить сессию старше 5 минут может только администратор', 'FORBIDDEN');
        }
      }
      const bar = await sessionBarTotal(client, id);
      if (bar > 0) {
        throw new HttpError(409, 'На сессии есть товары бара — удалите их или закройте сессию с оплатой');
      }
      // Предоплата возвращается клиенту: платежи и долг сессии аннулируются
      await setReason(client, `Сессия #${id} отменена${reason ? `: ${reason}` : ''}`);
      await client.query('UPDATE payments SET voided_at = now() WHERE session_id = $1 AND voided_at IS NULL', [id]);
      await client.query('UPDATE debts SET voided_at = now() WHERE session_id = $1 AND voided_at IS NULL', [id]);
      await client.query(
        `UPDATE sessions SET status = 'cancelled', ended_at = now(), closed_by = $1, paused_at = NULL,
                note = CASE WHEN $2 = '' THEN note ELSE $2 END
         WHERE id = $3`,
        [user.id, reason, id],
      );
      await audit(client, user.id, 'session.cancel', 'session', id, null, null, reason);
    });
    res.json({ ok: true });
  }),
);

// История сессий: пагинация, поиск, фильтры
sessionsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = req.query;
    let from = typeof q.from === 'string' ? q.from : null;
    let to = typeof q.to === 'string' ? q.to : null;
    const stationId = q.stationId ? Number(q.stationId) : null;
    const search = typeof q.q === 'string' ? q.q.trim() : '';
    const method = typeof q.method === 'string' ? q.method : '';
    const status = typeof q.status === 'string' ? q.status : '';
    const shiftId = q.shiftId ? Number(q.shiftId) : null;
    const limit = Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200);
    const offset = Math.max(Number(q.offset ?? 0) || 0, 0);

    const conditions: string[] = [`se.status <> 'active'`];
    const params: unknown[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };

    // Без права на отчёты — сегодняшний день клуба и смены, где работал сам (открытая смена идёт и через полночь)
    if (!can(req.user, 'reports.view')) {
      from = null;
      to = null;
      conditions.push(
        `((se.started_at AT TIME ZONE ${p(config.clubTimezone)})::date = ${p(todayInClubTz())}::date
          OR se.shift_id IN (SELECT id FROM shifts WHERE status = 'open' OR opened_by = ${p(req.user!.id)} OR closed_by = ${p(req.user!.id)}))`,
      );
    }
    if (from) conditions.push(`se.started_at >= ${p(from)}::timestamptz`);
    if (to) conditions.push(`se.started_at < ${p(to)}::timestamptz`);
    if (stationId) conditions.push(`se.station_id = ${p(stationId)}`);
    if (shiftId) conditions.push(`se.shift_id = ${p(shiftId)}`);
    if (status === 'closed' || status === 'cancelled') conditions.push(`se.status = ${p(status)}`);
    if (method) {
      if (method === 'card') conditions.push(`se.payment_method IN ('card', 'transfer')`);
      else conditions.push(`se.payment_method = ${p(method)}`);
    }
    if (search) {
      const like = p(likeContains(search));
      const esc = `ESCAPE '\\'`;
      conditions.push(
        `(LOWER(st.name) LIKE ${like} ${esc} OR LOWER(COALESCE(u2.full_name, '') || ' ' || COALESCE(u2.username, '')) LIKE ${like} ${esc}
          OR LOWER(COALESCE(u1.full_name, '') || ' ' || COALESCE(u1.username, '')) LIKE ${like} ${esc}
          OR LOWER(COALESCE(c.name, se.customer_name)) LIKE ${like} ${esc} OR CAST(se.id AS TEXT) = ${p(search.replace('#', ''))})`,
      );
    }
    const where = conditions.join(' AND ');
    const baseFrom = `FROM sessions se
       JOIN stations st ON st.id = se.station_id
       LEFT JOIN users u1 ON u1.id = se.opened_by
       LEFT JOIN users u2 ON u2.id = se.closed_by
       LEFT JOIN customers c ON c.id = se.customer_id
       WHERE ${where}`;

    const [rows, total] = await Promise.all([
      query(
        `SELECT se.*, st.name AS station_name, st.zone AS station_zone,
                COALESCE(NULLIF(u1.full_name, ''), u1.username) AS opened_by_name,
                COALESCE(NULLIF(u2.full_name, ''), u2.username) AS closed_by_name,
                c.name AS customer_display
         ${baseFrom}
         ORDER BY se.started_at DESC
         LIMIT ${p(limit)} OFFSET ${p(offset)}`,
        params,
      ),
      query<{ n: number; sum: string }>(
        `SELECT COUNT(*)::int AS n,
                COALESCE(SUM(COALESCE(se.total_due, se.amount_final)) FILTER (WHERE se.status = 'closed'), 0)::bigint AS sum
         ${baseFrom}`,
        params.slice(0, params.length - 2),
      ),
    ]);
    res.json({
      rows: rows.rows.map(sessionHistoryView),
      total: total.rows[0].n,
      sum: num(total.rows[0].sum),
      limit,
      offset,
    });
  }),
);
