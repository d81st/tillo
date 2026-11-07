import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { withTx, num, type Db } from '../../lib/db.js';

export const approvalsRouter = Router();

// ---------- Утверждение погашений владельцем («четыре глаза») ----------
// Кассир принял оплату долга — владелец сверяет кассу и карту и утверждает. Утверждённое окончательно.
approvalsRouter.get(
  '/approvals',
  requirePerm('debts.approve', 'reports.view'),
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'approved' ? 'approved' : 'open';
    const { rows } = await query(
      `SELECT p.id, p.created_at, p.created_by, p.amount, p.method, p.shift_id, p.review_status, p.review_note, p.reviewed_at,
              c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS received_by,
              COALESCE(NULLIF(rv.full_name, ''), rv.username) AS reviewed_by
       FROM payments p
       JOIN debts d ON d.id = p.debt_id
       JOIN customers c ON c.id = d.customer_id
       LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN users rv ON rv.id = p.reviewed_by
       WHERE p.source = 'debt' AND p.voided_at IS NULL
         AND ${status === 'open' ? `p.review_status IN ('pending', 'disputed')` : `p.review_status = 'approved' AND p.reviewed_at > now() - interval '30 days'`}
       ORDER BY p.created_at ${status === 'open' ? 'ASC' : 'DESC'}
       LIMIT 500`,
    );
    res.json({
      rows: rows.map((r) => ({
        paymentId: r.id,
        at: r.created_at,
        amount: num(r.amount),
        method: r.method,
        shiftId: r.shift_id,
        status: r.review_status,
        note: r.review_note,
        reviewedAt: r.reviewed_at,
        reviewedBy: r.reviewed_by,
        customerId: r.customer_id,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        receivedBy: r.received_by,
        receivedById: r.created_by,
      })),
    });
  }),
);

/** «Четыре глаза»: кто принял деньги, тот их не утверждает — проверяет другой человек */
async function assertNotOwnPayments(db: Db, userId: number, paymentIds: number[]) {
  const own = await db.query(`SELECT 1 FROM payments WHERE id = ANY($1::int[]) AND created_by = $2 LIMIT 1`, [paymentIds, userId]);
  if (own.rowCount) {
    throw new HttpError(403, 'Своё погашение утверждает другой человек — тот, кто сверяет кассу', 'OWN_PAYMENT');
  }
}

approvalsRouter.post(
  '/approvals/approve',
  requirePerm('debts.approve'),
  asyncHandler(async (req, res) => {
    const { paymentIds } = parseBody(z.object({ paymentIds: z.array(z.number().int().positive()).min(1).max(500) }), req.body);
    const out = await withTx(async (client) => {
      await assertNotOwnPayments(client, req.user!.id, paymentIds);
      const { rows } = await client.query<{ id: number; amount: string; method: string }>(
        `UPDATE payments SET review_status = 'approved', reviewed_by = $1, reviewed_at = now()
         WHERE id = ANY($2::int[]) AND source = 'debt' AND voided_at IS NULL AND review_status IN ('pending', 'disputed')
         RETURNING id, amount, method`,
        [req.user!.id, paymentIds],
      );
      const total = rows.reduce((a, r) => a + num(r.amount), 0);
      const cash = rows.filter((r) => r.method === 'cash').reduce((a, r) => a + num(r.amount), 0);
      if (rows.length) {
        await audit(client, req.user!.id, 'debt.payment_approve', 'payment', rows.length === 1 ? rows[0].id : null, null, {
          count: rows.length,
          total,
          cash,
          card: total - cash,
          paymentIds: rows.map((r) => r.id),
        });
      }
      return { approved: rows.length, total };
    });
    res.json(out);
  }),
);

approvalsRouter.post(
  '/approvals/:id(\\d+)/dispute',
  requirePerm('debts.approve'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { note } = parseBody(z.object({ note: z.string().trim().min(3, 'Опишите, что не сходится').max(300) }), req.body);
    await withTx(async (client) => {
      await assertNotOwnPayments(client, req.user!.id, [id]);
      const r = await client.query(
        `UPDATE payments SET review_status = 'disputed', reviewed_by = $1, reviewed_at = now(), review_note = $2
         WHERE id = $3 AND source = 'debt' AND voided_at IS NULL AND review_status IN ('pending', 'disputed')`,
        [req.user!.id, note, id],
      );
      if (!r.rowCount) throw new HttpError(404, 'Погашение не найдено или уже утверждено');
      await audit(client, req.user!.id, 'debt.payment_dispute', 'payment', id, null, null, note);
    });
    res.json({ ok: true });
  }),
);
