import { Router } from 'express';
import { requireModule } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import { withTx, num } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { getOpenShift, requireOpenShift } from '../../lib/shift.js';
import { shiftSummary } from './service.js';

export const shiftsRouter = Router();
shiftsRouter.use(authRequired, requireModule('shifts'));

/** Текущая смена (или null) с живой сводкой */
shiftsRouter.get(
  '/current',
  asyncHandler(async (_req, res) => {
    const open = await getOpenShift(pool);
    res.json({ shift: open ? await shiftSummary(pool, open.id) : null });
  }),
);

/** Открыть смену: работник сам, с наличными на начало */
shiftsRouter.post(
  '/open',
  requirePerm('shift.open'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({ cashStart: z.number().int().min(0, 'Сумма не может быть отрицательной'), note: z.string().max(300).optional().default('') }),
      req.body,
      'Укажите наличные в кассе на начало смены',
    );
    try {
      const { rows } = await query<{ id: number }>(
        `INSERT INTO shifts (status, opened_at, opened_by, cash_start, note)
         VALUES ('open', now(), $1, $2, $3) RETURNING id`,
        [req.user!.id, b.cashStart, b.note],
      );
      await audit(pool, req.user!.id, 'shift.open', 'shift', rows[0].id, null, { cashStart: b.cashStart });
      res.status(201).json(await shiftSummary(pool, rows[0].id));
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Смена уже открыта', 'SHIFT_OPEN');
      throw err;
    }
  }),
);

/** Инкассация / внесение наличных в течение смены */
shiftsRouter.post(
  '/cash-movements',
  requirePerm('shift.close', 'shift.confirm'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        kind: z.enum(['withdrawal', 'deposit']),
        amount: z.number().int().positive('Сумма должна быть больше нуля'),
        comment: z.string().trim().max(200).optional().default(''),
      }),
      req.body,
    );
    const shift = await requireOpenShift(pool);
    const { rows } = await query<{ id: number }>(
      `INSERT INTO cash_movements (shift_id, kind, amount, comment, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [shift.id, b.kind, b.amount, b.comment, req.user!.id],
    );
    await audit(pool, req.user!.id, `cash.${b.kind}`, 'shift', shift.id, null, { amount: b.amount }, b.comment);
    res.status(201).json({ id: rows[0].id });
  }),
);

/** Закрыть смену со сверкой наличных. Нельзя закрыть при активных сессиях. */
shiftsRouter.post(
  '/close',
  requirePerm('shift.close'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({ cashActual: z.number().int().min(0), note: z.string().max(500).optional().default('') }),
      req.body,
      'Укажите фактические наличные',
    );
    const id = await withTx(async (client) => {
      const open = await getOpenShift(client, true);
      if (!open) throw new HttpError(409, 'Нет открытой смены', 'NO_SHIFT');
      const active = await client.query(
        `SELECT se.id, st.name FROM sessions se JOIN stations st ON st.id = se.station_id
         WHERE se.status = 'active' ORDER BY st.sort_order, st.id`,
      );
      if (active.rowCount) {
        throw new HttpError(
          409,
          `Сначала закройте активные сессии: ${active.rows.map((r) => r.name).join(', ')}`,
          'ACTIVE_SESSIONS',
        );
      }
      const sum = await shiftSummary(client, open.id);
      await client.query(
        `UPDATE shifts
         SET status = 'closed', closed_at = now(), closed_by = $1,
             sessions_count = $2, total_minutes = $3, cash_expected = $4, card_expected = $5,
             transfer_expected = 0, cash_actual = $6, discrepancy = $7, revenue = $8, expenses_total = $9,
             note = CASE WHEN $10 = '' THEN note ELSE $10 END
         WHERE id = $11`,
        [
          req.user!.id,
          sum.sessionsCount,
          sum.totalMinutes,
          sum.expectedCash,
          sum.card.totalIn - sum.card.expenses,
          b.cashActual,
          b.cashActual - sum.expectedCash,
          sum.revenue,
          sum.expenses,
          b.note,
          open.id,
        ],
      );
      await audit(client, req.user!.id, 'shift.close', 'shift', open.id, null, {
        expectedCash: sum.expectedCash,
        cashActual: b.cashActual,
      });
      return open.id;
    });
    res.json(await shiftSummary(pool, id));
  }),
);

/** Подтверждение смены админом; правка факта наличных пишется в аудит */
shiftsRouter.post(
  '/:id(\\d+)/confirm',
  requirePerm('shift.confirm'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(
      z.object({ cashActual: z.number().int().min(0).optional(), note: z.string().max(500).optional() }),
      req.body,
    );
    await withTx(async (client) => {
      const cur = await client.query(
        `SELECT status, cash_actual, cash_expected, note, opened_by, closed_by FROM shifts WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const s = cur.rows[0];
      if (!s) throw new HttpError(404, 'Смена не найдена');
      if (s.status === 'open') throw new HttpError(409, 'Смена ещё открыта');
      // Принятая смена окончательна: её деньги уже сверены
      if (s.status === 'confirmed') throw new HttpError(409, 'Смена уже принята', 'SHIFT_CONFIRMED');
      // «Четыре глаза»: свою смену принимает другой человек
      if (s.opened_by === req.user!.id || s.closed_by === req.user!.id) {
        throw new HttpError(403, 'Свою смену принимает другой человек', 'OWN_SHIFT');
      }
      const cashActual = b.cashActual ?? (s.cash_actual === null ? null : num(s.cash_actual));
      await client.query(
        `UPDATE shifts SET status = 'confirmed', confirmed_at = now(), confirmed_by = $1,
                cash_actual = $2, discrepancy = CASE WHEN $2::bigint IS NULL THEN discrepancy ELSE $2::bigint - cash_expected END,
                note = COALESCE($3, note)
         WHERE id = $4`,
        [req.user!.id, cashActual, b.note ?? null, id],
      );
      await audit(client, req.user!.id, 'shift.confirm', 'shift', id,
        { cashActual: s.cash_actual === null ? null : num(s.cash_actual), note: s.note },
        { cashActual, note: b.note ?? s.note });
    });
    res.json(await shiftSummary(pool, id));
  }),
);

/** Список смен */
shiftsRouter.get(
  '/',
  requirePerm('reports.view', 'shift.confirm'),
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 30) || 30, 100);
    const offset = Math.max(Number(req.query.offset ?? 0) || 0, 0);
    const { rows } = await query(
      `SELECT sh.id, sh.status, sh.opened_at, sh.closed_at, sh.cash_start, sh.sessions_count, sh.total_minutes,
              sh.cash_expected, sh.card_expected, sh.transfer_expected, sh.cash_actual, sh.discrepancy,
              sh.revenue, sh.expenses_total, sh.note, sh.confirmed_at, sh.opened_by AS opened_by_id, sh.closed_by AS closed_by_id,
              COALESCE(NULLIF(u1.full_name, ''), u1.username) AS opened_by,
              COALESCE(NULLIF(u2.full_name, ''), u2.username) AS closed_by,
              COALESCE(NULLIF(u3.full_name, ''), u3.username) AS confirmed_by
       FROM shifts sh
       LEFT JOIN users u1 ON u1.id = sh.opened_by
       LEFT JOIN users u2 ON u2.id = sh.closed_by
       LEFT JOIN users u3 ON u3.id = sh.confirmed_by
       ORDER BY COALESCE(sh.closed_at, sh.opened_at) DESC NULLS LAST, sh.id DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        status: r.status,
        openedAt: r.opened_at,
        closedAt: r.closed_at,
        openedBy: r.opened_by,
        closedBy: r.closed_by,
        openedById: r.opened_by_id,
        closedById: r.closed_by_id,
        confirmedBy: r.confirmed_by,
        confirmedAt: r.confirmed_at,
        cashStart: num(r.cash_start),
        sessionsCount: r.sessions_count,
        totalMinutes: r.total_minutes,
        cashExpected: num(r.cash_expected),
        cardExpected: num(r.card_expected) + num(r.transfer_expected),
        cashActual: r.cash_actual === null ? null : num(r.cash_actual),
        discrepancy: r.discrepancy === null ? null : num(r.discrepancy),
        revenue: r.revenue === null ? null : num(r.revenue),
        expenses: r.expenses_total === null ? null : num(r.expenses_total),
        note: r.note,
      })),
    );
  }),
);

shiftsRouter.get(
  '/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const open = await getOpenShift(pool);
    if (!(open?.id === id || can(req.user, 'reports.view') || can(req.user, 'shift.confirm'))) {
      throw new HttpError(403, 'Недостаточно прав', 'FORBIDDEN');
    }
    res.json(await shiftSummary(pool, id));
  }),
);
