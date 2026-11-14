import { asSystem, query } from '../../db/pool.js';
import { num, withTx } from '../../core/db.js';
import { auditBusiness } from '../../core/audit.js';
import { platformSettings } from '../../core/platform.js';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { AccessInput, PaymentInput, PlanInput, PlatformSettingsInput } from './billing.schema.js';
import type { BillingPayment, BillingPlan, MySubscription, PlatformBilling } from './billing.types.js';

interface PlanRow {
  id: number;
  name: string;
  price: string;
  description: string;
  is_active: boolean;
}
const planView = (r: PlanRow): BillingPlan => ({ id: r.id, name: r.name, price: num(r.price), description: r.description, isActive: r.is_active });

async function plans(activeOnly: boolean): Promise<BillingPlan[]> {
  const { rows } = await asSystem(() =>
    query<PlanRow>(`SELECT id, name, price, description, is_active FROM billing_plans ${activeOnly ? 'WHERE is_active' : ''} ORDER BY sort_order, price, id`),
  );
  return rows.map(planView);
}

interface PaymentRow {
  id: number;
  plan_name: string;
  months: number;
  amount: string;
  period_from: Date;
  period_to: Date;
  note: string;
  created_at: Date;
}

/** Оплаты подписки одного бизнеса — новые сверху */
export async function businessPayments(businessId: number): Promise<BillingPayment[]> {
  const { rows } = await asSystem(() =>
    query<PaymentRow>(
      `SELECT id, plan_name, months, amount, period_from, period_to, note, created_at
       FROM billing_payments WHERE business_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`,
      [businessId],
    ),
  );
  return rows.map((r) => ({
    id: r.id,
    planName: r.plan_name,
    months: r.months,
    amount: num(r.amount),
    periodFrom: r.period_from,
    periodTo: r.period_to,
    note: r.note,
    createdAt: r.created_at,
  }));
}

/** Подписка своего бизнеса: состояние, тарифы и как оплатить. Историю оплат видит только владелец */
export async function mySubscription(u: AuthUser): Promise<MySubscription> {
  const settings = await platformSettings();
  return {
    subscription: u.subscription,
    plans: await plans(true),
    payContact: settings.payContact,
    graceDays: settings.graceDays,
    payments: u.role === 'owner' && u.businessId ? await businessPayments(u.businessId) : [],
  };
}

export async function platformBilling(): Promise<PlatformBilling> {
  return { settings: await platformSettings(), plans: await plans(false) };
}

export async function savePlatformSettings(b: PlatformSettingsInput): Promise<PlatformBilling> {
  await asSystem(() =>
    query(
      `INSERT INTO platform_settings (id, signup_open, trial_days, grace_days, pay_contact) VALUES (1, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET signup_open = $1, trial_days = $2, grace_days = $3, pay_contact = $4, updated_at = now()`,
      [b.signupOpen, b.trialDays, b.graceDays, b.payContact],
    ),
  );
  return platformBilling();
}

export async function savePlan(id: number | null, b: PlanInput): Promise<BillingPlan> {
  const { rows } = await asSystem(() =>
    id
      ? query<PlanRow>(
          `UPDATE billing_plans SET name = $2, price = $3, description = $4, is_active = $5 WHERE id = $1
           RETURNING id, name, price, description, is_active`,
          [id, b.name, b.price, b.description, b.isActive],
        )
      : query<PlanRow>(
          `INSERT INTO billing_plans (name, price, description, is_active) VALUES ($1, $2, $3, $4)
           RETURNING id, name, price, description, is_active`,
          [b.name, b.price, b.description, b.isActive],
        ),
  );
  if (!rows[0]) throw new HttpError(404, 'Тариф не найден');
  return planView(rows[0]);
}

/** Удалить тариф: у бизнесов на нём тариф снимается, в истории оплат название остаётся */
export async function removePlan(id: number) {
  const r = await asSystem(() => query('DELETE FROM billing_plans WHERE id = $1', [id]));
  if (!r.rowCount) throw new HttpError(404, 'Тариф не найден');
  return { ok: true };
}

/**
 * Принять оплату подписки: срок продлевается от конца оплаченного периода (или от сегодня, если он уже прошёл).
 * Запись видна владельцу в журнале бизнеса и в истории оплат.
 */
export async function recordPayment(businessId: number, b: PaymentInput, userId: number) {
  return asSystem(() =>
    withTx(async (client) => {
      const biz = await client.query<{ paid_until: Date | null }>('SELECT paid_until FROM businesses WHERE id = $1 FOR UPDATE', [businessId]);
      if (!biz.rows[0]) throw new HttpError(404, 'Бизнес не найден');
      let planName = '';
      if (b.planId) {
        const p = await client.query<{ name: string }>('SELECT name FROM billing_plans WHERE id = $1', [b.planId]);
        if (!p.rows[0]) throw new HttpError(400, 'Тариф не найден', 'VALIDATION', 'planId');
        planName = p.rows[0].name;
      }
      const upd = await client.query<{ period_from: Date; paid_until: Date }>(
        `UPDATE businesses SET
           paid_until = GREATEST(COALESCE(paid_until, now()), now()) + make_interval(months => $2),
           plan_id = COALESCE($3, plan_id)
         WHERE id = $1
         RETURNING GREATEST(COALESCE($4::timestamptz, now()), now()) AS period_from, paid_until`,
        [businessId, b.months, b.planId ?? null, biz.rows[0].paid_until],
      );
      const { period_from: from, paid_until: to } = upd.rows[0];
      await client.query(
        `INSERT INTO billing_payments (business_id, plan_id, plan_name, months, amount, period_from, period_to, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [businessId, b.planId ?? null, planName, b.months, b.amount, from, to, b.note, userId],
      );
      await auditBusiness(client, businessId, userId, 'platform.subscription_payment', { plan: planName, months: b.months, amount: b.amount, paidUntil: to }, b.note);
      return { paidUntil: to };
    }),
  );
}

/** Доступ без оплаты: «без ограничения» (свои и партнёрские бизнесы) или новый срок пробного периода */
export async function setAccess(businessId: number, b: AccessInput, userId: number) {
  // Конец дня по времени бизнесов платформы: «до 20 числа» значит весь день 20-го
  const trialUntil = b.trialUntil ? `${b.trialUntil} 23:59:59` : null;
  await asSystem(() =>
    withTx(async (client) => {
      const r = await client.query(
        `UPDATE businesses SET
           billing_free = COALESCE($2, billing_free),
           trial_until = COALESCE(($3::timestamp AT TIME ZONE $4), trial_until)
         WHERE id = $1`,
        [businessId, b.free ?? null, trialUntil, config.businessTimezone],
      );
      if (!r.rowCount) throw new HttpError(404, 'Бизнес не найден');
      await auditBusiness(client, businessId, userId, 'platform.subscription_access', { free: b.free, trialUntil: b.trialUntil });
    }),
  );
  return { ok: true };
}
