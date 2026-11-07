import { Router } from 'express';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseId } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { num } from '../../lib/db.js';
import { creditHistory, effectiveLimit, type TrustStatus } from '../../lib/credit.js';
import { getSettings } from '../../lib/settings.js';
import { DEBT_ROWS } from './sql.js';

export const ledgerRouter = Router();

// Кредитная история клиента: журнал движений с остатком после каждого, цифры и подсказка статуса
ledgerRouter.get(
  '/customers/:id(\\d+)',
  requirePerm('debts.manage', 'reports.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const c = await query(
      `SELECT c.id, c.name, c.phone, c.trust_status, c.credit_limit, c.consent_at,
              g.id AS g_id, g.name AS g_name, g.phone AS g_phone, g.trust_status AS g_status
       FROM customers c LEFT JOIN customers g ON g.id = c.guarantor_id WHERE c.id = $1`,
      [id],
    );
    const cust = c.rows[0];
    if (!cust) throw new HttpError(404, 'Клиент не найден');
    const ledger = await query(
      `SELECT l.id, l.kind, l.amount, l.reason, l.method, l.debt_id, l.payment_id, l.created_at,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name,
              d.source, d.session_id, d.sale_id, st.name AS station_name,
              p.voided_at AS payment_voided_at, sh.status AS payment_shift_status,
              p.review_status, p.review_note, p.reviewed_at,
              COALESCE(NULLIF(rv.full_name, ''), rv.username) AS reviewed_by_name
       FROM debt_ledger l
       LEFT JOIN users u ON u.id = l.created_by
       LEFT JOIN debts d ON d.id = l.debt_id
       LEFT JOIN sessions se ON se.id = d.session_id
       LEFT JOIN stations st ON st.id = se.station_id
       LEFT JOIN payments p ON p.id = l.payment_id
       LEFT JOIN shifts sh ON sh.id = p.shift_id
       LEFT JOIN users rv ON rv.id = p.reviewed_by
       WHERE l.customer_id = $1
       ORDER BY l.created_at, l.id`,
      [id],
    );
    const debts = await query(`SELECT x.id, x.remaining, x.created_at, x.due_date FROM (${DEBT_ROWS}) x WHERE x.customer_id = $1 ORDER BY x.created_at, x.id`, [id]);
    const remainingByDebt = new Map(debts.rows.map((d) => [d.id as number, num(d.remaining)]));
    const [credit, settings] = await Promise.all([creditHistory(pool, id), getSettings(pool)]);
    let balance = 0;
    const events = ledger.rows.map((l) => {
      balance += num(l.amount);
      const type = l.kind === 'charge' ? 'debt' : l.kind;
      const title =
        l.kind === 'charge'
          ? l.reason ||
            (l.source === 'session' ? `Сессия #${l.session_id}${l.station_name ? ` · ${l.station_name}` : ''}` : l.source === 'sale' ? `Бар, чек #${l.sale_id}` : 'Долг')
          : l.kind === 'payment'
            ? l.method === 'card' ? 'Оплата картой' : 'Оплата наличными'
            : l.kind === 'writeoff'
              ? `Списано: ${l.reason}`
              : l.reason || 'Исправление';
      return {
        id: Number(l.id),
        type,
        at: l.created_at,
        amount: num(l.amount),
        balance,
        title,
        user: l.user_name,
        debtId: l.debt_id,
        paymentId: l.payment_id ?? undefined,
        method: l.method ?? undefined,
        // Отменить можно только действующую, ещё не утверждённую оплату из несданной смены
        canVoid:
          l.kind === 'payment' && !l.payment_voided_at && l.review_status !== 'approved' && (!l.payment_shift_status || l.payment_shift_status === 'open'),
        review:
          l.kind === 'payment' && !l.payment_voided_at && l.review_status
            ? { status: l.review_status, note: l.review_note, at: l.reviewed_at, by: l.reviewed_by_name }
            : undefined,
        debtRemaining: l.kind === 'charge' ? (remainingByDebt.get(l.debt_id) ?? 0) : undefined,
      };
    });
    const oldestActive = debts.rows.find((d) => num(d.remaining) > 0);
    res.json({
      customer: {
        id: cust.id,
        name: cust.name,
        phone: cust.phone,
        trustStatus: cust.trust_status,
        personalLimit: cust.credit_limit === null ? null : num(cust.credit_limit),
        consentAt: cust.consent_at,
        guarantor: cust.g_id ? { id: cust.g_id, name: cust.g_name, phone: cust.g_phone, trustStatus: cust.g_status } : null,
      },
      limit: effectiveLimit(settings, cust as { trust_status: TrustStatus; credit_limit: string | null }),
      credit,
      total: ledger.rows.filter((l) => l.kind === 'charge').reduce((a, l) => a + num(l.amount), 0),
      paid: -ledger.rows.filter((l) => l.kind === 'payment').reduce((a, l) => a + num(l.amount), 0),
      writtenOff: -ledger.rows.filter((l) => l.kind === 'writeoff').reduce((a, l) => a + num(l.amount), 0),
      remaining: Math.max(0, credit.balance),
      oldestActiveAt: oldestActive?.created_at ?? null,
      dueDate: credit.nextDueDate,
      events,
    });
  }),
);
