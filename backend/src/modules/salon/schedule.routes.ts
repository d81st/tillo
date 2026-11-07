import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { withTx } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { config } from '../../config.js';
import { todayInClubTz } from '../../lib/clock.js';
import { freeSlots, isDate, mastersOnDate, minutesToTime } from '../../lib/salonSchedule.js';
import { getSettings } from '../../lib/settings.js';
import { assertMaster } from './access.js';
import { durationOf, loadServices } from './visits.model.js';

export const scheduleRouter = Router();

/* ============================== Мастера ============================== */

// Мастера и их рабочее время на дату (по умолчанию — сегодня): кто работает, кто выходной, кто сейчас с клиентом
scheduleRouter.get(
  '/masters',
  asyncHandler(async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : todayInClubTz();
    const [{ rows }, days] = await Promise.all([
      query(
        `SELECT u.id, COALESCE(NULLIF(u.full_name, ''), u.username) AS name, u.commission_pct,
                (SELECT v.id FROM visits v WHERE v.master_id = u.id AND v.status = 'in_service' LIMIT 1) AS busy_visit_id
         FROM users u
         WHERE u.is_active AND (u.is_master OR u.role = 'master')
         ORDER BY name`,
      ),
      mastersOnDate(pool, date),
    ]);
    const byId = new Map(days.map((d) => [d.id, d]));
    res.json(
      rows.map((r) => {
        const d = byId.get(r.id);
        return {
          id: r.id,
          name: r.name,
          commissionPct: Number(r.commission_pct),
          busyVisitId: r.busy_visit_id,
          date,
          hours: d?.window ? { from: minutesToTime(d.window.start), to: minutesToTime(d.window.end) } : null,
          hoursBasis: d?.basis ?? 'salon',
          hoursNote: d?.note ?? '',
        };
      }),
    );
  }),
);

/* ============================== Свободное время ============================== */

// Свободное время на дату: для записи кассиром и клиентом через бота
scheduleRouter.get(
  '/slots',
  requirePerm('visits.manage', 'visits.own'),
  asyncHandler(async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : todayInClubTz();
    const masterId = req.query.masterId ? Number(req.query.masterId) : undefined;
    const ids = typeof req.query.serviceIds === 'string' && req.query.serviceIds ? req.query.serviceIds.split(',').map(Number) : [];
    const services = await loadServices(pool, ids.filter((n) => Number.isInteger(n)));
    const durationMin = services.length ? durationOf(services) : Math.max(15, Math.min(600, Number(req.query.durationMin) || 30));
    const exclude = req.query.excludeVisitId ? Number(req.query.excludeVisitId) : undefined;
    res.json({ date, durationMin, slots: await freeSlots(pool, { date, durationMin, masterId, leadMin: 0, excludeVisitId: exclude }) });
  }),
);

/* ============================== График мастеров ============================== */

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время в формате ЧЧ:ММ');

scheduleRouter.get(
  '/schedules',
  asyncHandler(async (_req, res) => {
    const settings = await getSettings(pool);
    const [masters, week, offs] = await Promise.all([
      query<{ id: number; name: string }>(
        `SELECT u.id, COALESCE(NULLIF(u.full_name, ''), u.username) AS name FROM users u
         WHERE u.is_active AND (u.is_master OR u.role = 'master') ORDER BY name`,
      ),
      query<{ user_id: number; dow: number; f: string | null; t: string | null }>(
        `SELECT user_id, dow, to_char(start_time, 'HH24:MI') AS f, to_char(end_time, 'HH24:MI') AS t FROM master_schedules ORDER BY user_id, dow`,
      ),
      query<{ id: number; user_id: number; day: string; f: string | null; t: string | null; note: string }>(
        `SELECT id, user_id, day::text, to_char(start_time, 'HH24:MI') AS f, to_char(end_time, 'HH24:MI') AS t, note
         FROM master_day_offs WHERE day >= $1::date ORDER BY day`,
        [todayInClubTz()],
      ),
    ]);
    res.json({
      salonHours: { from: settings.openTime, to: settings.closeTime },
      masters: masters.rows.map((m) => {
        const rows = week.rows.filter((w) => w.user_id === m.id);
        return {
          id: m.id,
          name: m.name,
          // Нет графика — работает в часы салона
          custom: rows.length > 0,
          week: rows.map((w) => ({ dow: w.dow, from: w.f, to: w.t })),
          dayOffs: offs.rows.filter((o) => o.user_id === m.id).map((o) => ({ id: o.id, day: o.day, from: o.f, to: o.t, note: o.note })),
        };
      }),
    });
  }),
);

// График мастера на неделю: 7 дней, у выходного часы пустые; custom: false — работать в часы салона
scheduleRouter.put(
  '/schedules/:userId(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const userId = parseId(req.params.userId);
    const b = parseBody(
      z.object({
        custom: z.boolean(),
        week: z
          .array(z.object({ dow: z.number().int().min(1).max(7), from: hhmm.nullable(), to: hhmm.nullable() }))
          .max(7)
          .default([]),
      }),
      req.body,
    );
    for (const w of b.week) {
      if ((w.from === null) !== (w.to === null)) throw new HttpError(400, 'Укажите начало и конец рабочего дня', 'VALIDATION', 'week');
      if (w.from && w.to && w.to <= w.from) throw new HttpError(400, 'Конец рабочего дня позже начала', 'VALIDATION', 'week');
    }
    if (new Set(b.week.map((w) => w.dow)).size !== b.week.length) throw new HttpError(400, 'День недели указан дважды', 'VALIDATION', 'week');
    if (b.custom && !b.week.some((w) => w.from)) throw new HttpError(400, 'Отметьте хотя бы один рабочий день', 'VALIDATION', 'week');
    await withTx(async (client) => {
      await assertMaster(client, userId);
      await client.query('DELETE FROM master_schedules WHERE user_id = $1', [userId]);
      if (b.custom) {
        for (let dow = 1; dow <= 7; dow++) {
          const w = b.week.find((x) => x.dow === dow);
          await client.query('INSERT INTO master_schedules (user_id, dow, start_time, end_time) VALUES ($1, $2, $3, $4)', [
            userId, dow, w?.from ?? null, w?.to ?? null,
          ]);
        }
      }
      await audit(client, req.user!.id, 'salon.schedule', 'user', userId, null, { custom: b.custom, week: b.custom ? b.week : [] });
    });
    res.json({ ok: true });
  }),
);

// Выходной, отпуск или другие часы на конкретную дату
scheduleRouter.post(
  '/day-offs',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        userId: z.number().int(),
        day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Выберите дату'),
        toDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        from: hhmm.nullable().optional().default(null),
        to: hhmm.nullable().optional().default(null),
        note: z.string().trim().max(80).optional().default(''),
      }),
      req.body,
    );
    if ((b.from === null) !== (b.to === null)) throw new HttpError(400, 'Укажите начало и конец или отметьте весь день', 'VALIDATION', 'from');
    if (b.from && b.to && b.to <= b.from) throw new HttpError(400, 'Конец позже начала', 'VALIDATION', 'to');
    if (b.day < todayInClubTz()) throw new HttpError(400, 'Эта дата уже прошла', 'VALIDATION', 'day');
    const last = b.toDay ?? b.day;
    if (last < b.day) throw new HttpError(400, 'Дата «по» раньше даты «с»', 'VALIDATION', 'toDay');
    const days: string[] = [];
    for (let d = new Date(`${b.day}T12:00:00Z`); d.toISOString().slice(0, 10) <= last; d.setUTCDate(d.getUTCDate() + 1)) {
      days.push(d.toISOString().slice(0, 10));
      if (days.length > 62) throw new HttpError(400, 'Не больше двух месяцев за раз', 'VALIDATION', 'toDay');
    }
    const result = await withTx(async (client) => {
      await assertMaster(client, b.userId);
      for (const day of days) {
        await client.query(
          `INSERT INTO master_day_offs (user_id, day, start_time, end_time, note, created_by) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (user_id, day) DO UPDATE SET start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, note = EXCLUDED.note`,
          [b.userId, day, b.from, b.to, b.note, req.user!.id],
        );
      }
      // Записи, которые попали на выходной, не отменяем сами — показываем администратору, чтобы перенёс
      const clash = await client.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM visits
         WHERE master_id = $1 AND status = 'booked' AND (starts_at AT TIME ZONE $2)::date = ANY($3::date[])`,
        [b.userId, config.clubTimezone, days],
      );
      await audit(client, req.user!.id, 'salon.day_off', 'user', b.userId, null, { days, from: b.from, to: b.to, note: b.note });
      return { days: days.length, bookedOnThoseDays: clash.rows[0].n };
    });
    res.status(201).json(result);
  }),
);

scheduleRouter.delete(
  '/day-offs/:id(\\d+)',
  requirePerm('services.manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { rows } = await query<{ user_id: number; day: string }>('DELETE FROM master_day_offs WHERE id = $1 RETURNING user_id, day::text', [id]);
    if (!rows[0]) throw new HttpError(404, 'Выходной не найден');
    await audit(pool, req.user!.id, 'salon.day_off_remove', 'user', rows[0].user_id, { day: rows[0].day }, null);
    res.json({ ok: true });
  }),
);
