import { z } from 'zod';
import { HttpError } from '../../../middleware/errors.js';
import { assertPerm, can } from '../../../middleware/auth.js';
import { withTx, num, setReason } from '../../../core/lib/db.js';
import { audit } from '../../../core/lib/audit.js';
import { requireOpenShift } from '../../../core/lib/shift.js';
import { methodLabel, settle } from '../../../core/lib/settlement.js';
import { calcBarTotal, calcEarlyCharge, calcMinutes, calcTimeCharge, calcTotalDue, discountFromPercent, sessionForgotten } from './sessions.billing.js';
import { sessionBarTotal, sessionPaid } from './sessions.service.js';
import { lockActive } from './sessions.context.js';
import { applyMembership } from '../memberships/index.js';
import { earnPoints, redeemPoints } from '../../../core/lib/loyalty.js';
import { closeSchema } from './sessions.close.schema.js';
import type { AuthUser } from '../../../middleware/auth.js';
import { changed } from '../../../core/live/index.js';

export async function closeSession(id: number, b: z.infer<typeof closeSchema>, user: AuthUser) {
  const emergency = false;

  const result = await withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const s = await lockActive(client, id);
    // Не billAt: сдвигом времени счёта порог не обойти
    if (sessionForgotten(s, new Date()) && !b.longConfirmed) {
      throw new HttpError(400, 'Сессия идёт дольше 6 часов. Проверьте сумму и подтвердите, что гость был здесь всё это время', 'LONG_SESSION');
    }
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
       WHERE ref_type = 'session' AND ref_id = $1 AND payment_method IS NULL AND deleted_at IS NULL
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
    const alreadyPaid = await sessionPaid(client, id);
    let debtTotal = num(s.debt_amount);
    // Баллы клиента — скидка «Баллы» на то, что ещё не оплачено (предоплату баллами не меняют на деньги)
    let pointsUsed = 0;
    if (b.loyalty?.redeem) {
      pointsUsed = (await redeemPoints(client, {
        customerId: b.loyalty.customerId,
        points: b.loyalty.redeem,
        base: Math.max(0, base - discount - alreadyPaid - debtTotal),
        reason: `Сессия #${id}`,
        ref: { sessionId: id },
        userId: user.id,
      })).points;
      discount += pointsUsed;
      discountReason = [discountReason, `баллы ${pointsUsed}`].filter(Boolean).join('; ');
    }
    const totalDue = calcTotalDue(timeFinal, barAmount, discount);

    // Абонемент оплачивает время (не бар): минуты списываются, сумма — доля стоимости времени.
    // Не больше, чем осталось оплатить, — иначе «переплата» ушла бы возвратом живых денег
    let membership: { id: number; minutes: number; amount: number; customerId: number } | null = null;
    if (b.membershipId) {
      const m = await applyMembership(client, { membershipId: b.membershipId, sessionId: id, customerId: s.customer_id, customerName: s.customer_name ?? '', stationId: s.station_id, minutes, timeAmount: timeFinal });
      membership = { id: b.membershipId, minutes: m.minutes, amount: Math.min(m.amount, Math.max(0, totalDue - alreadyPaid - debtTotal)), customerId: m.customerId };
    }
    const remaining = totalDue - alreadyPaid - debtTotal - (membership?.amount ?? 0);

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
    let customerId = s.customer_id ?? membership?.customerId ?? null;
    if (remaining >= 0) {
      const r = await settle(client, {
        due: remaining,
        settlement,
        source: 'session',
        ref: { type: 'session', id },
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
          `SELECT id, amount FROM debts WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL ORDER BY id DESC FOR UPDATE`,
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
          `INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, kind, ref_type, ref_id, note)
           VALUES ($1, $2, $3, $4, $5, 'session', 'refund', 'session', $6, 'Возврат клиенту')`,
          [endedAt, user.id, shift.id, b.refundMethod, -excess, id],
        );
      }
    }

    // Баллы за оплату деньгами — за всю сессию (предоплата тоже), минус возврат
    const pointsEarned = await earnPoints(client, {
      customerId: b.loyalty?.customerId ?? customerId,
      paid: alreadyPaid + paidNow - refund,
      reason: `Сессия #${id}`,
      ref: { sessionId: id },
      userId: user.id,
    });

    // Итоговый способ оплаты сессии — по всем её платежам и долгу
    const methods = await client.query<{ method: string; total: string }>(
      `SELECT method, SUM(amount)::bigint AS total FROM payments
       WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL GROUP BY method`,
      [id],
    );
    const label = methodLabel(
      [
        ...methods.rows.map((m) => ({ method: m.method === 'transfer' ? 'card' : m.method, amount: num(m.total) })),
        ...(membership?.amount ? [{ method: 'membership', amount: membership.amount }] : []),
      ],
      debtTotal,
    );

    await client.query(
      `UPDATE sessions
       SET status = 'closed', ended_at = $1, minutes = $2, amount = $3, amount_final = $4,
           payment_method = $5, note = CASE WHEN $6 = '' THEN note ELSE $6 END, closed_by = $7,
           bar_amount = $8, total_due = $9, discount_amount = $10, discount_reason = $11,
           debt_amount = $12, paused_seconds = $13, paused_at = NULL, customer_id = $14, early_finish = $16,
           membership_id = $17, membership_minutes = $18, membership_amount = $19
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
        membership?.id ?? null,
        membership?.minutes ?? 0,
        membership?.amount ?? 0,
      ],
    );
    if (membership) {
      await audit(client, user.id, 'session.membership', 'session', id, null, { membershipId: membership.id, minutes: membership.minutes, amount: membership.amount });
    }
    if (early) {
      await audit(client, user.id, 'session.early_finish', 'session', id, { amount: fullAmount, plannedMinutes: s.planned_minutes }, { amount: timeAmount, minutes });
    }
    if (barSales.rows.length) {
      changed('sales');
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
      membershipMinutes: membership?.minutes ?? 0,
      pointsUsed,
      pointsEarned,
      membershipAmount: membership?.amount ?? 0,
      endedAt,
    };
  });
  return (result);
}

export async function cancelSession(id: number, user: AuthUser, reason: string) {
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
    await client.query(`UPDATE payments SET voided_at = now() WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL`, [id]);
    await client.query(`UPDATE debts SET voided_at = now() WHERE ref_type = 'session' AND ref_id = $1 AND voided_at IS NULL`, [id]);
    await client.query(
      `UPDATE sessions SET status = 'cancelled', ended_at = now(), closed_by = $1, paused_at = NULL,
              note = CASE WHEN $2 = '' THEN note ELSE $2 END
       WHERE id = $3`,
      [user.id, reason, id],
    );
    await audit(client, user.id, 'session.cancel', 'session', id, null, null, reason);
  });
  return ({ ok: true });
}
