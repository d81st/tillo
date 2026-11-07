import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { assertPerm, can, isManager, requirePerm } from '../../middleware/auth.js';
import { withTx, num, setReason } from '../../lib/db.js';
import { audit } from '../../lib/audit.js';
import { requireOpenShift } from '../../lib/shift.js';
import { methodLabel, settle, settlementSchema } from '../../lib/settlement.js';
import {
  calcBarTotal,
  calcEarlyCharge,
  calcMinutes,
  calcTimeCharge,
  calcTotalDue,
  discountFromPercent,
} from './billing.js';
import {
  sessionBarTotal,
  sessionPaid,
} from './service.js';
import { lockActive, notOwner } from './context.js';

export const closeRouter = Router();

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
closeRouter.post(
  '/:id(\\d+)/close',
  requirePerm('session.close'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(closeSchema, req.body, 'Укажите способ оплаты');
    const user = req.user!;

    if (b.amountFinal !== undefined && !isManager(user)) {
      throw new HttpError(403, 'Изменить сумму может только администратор', 'FORBIDDEN', 'amountFinal');
    }
    // Владелец сессии не закрывает (аварийной остановки владельцем больше нет)
    if (user.role === 'owner') throw new HttpError(403, 'Владелец не ведёт игры — это делают администратор и кассиры смены', 'OWNER_NO_SESSIONS');
    const emergency = false;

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
closeRouter.post(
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
