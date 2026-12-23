import { asSystem, query } from '../../db/pool.js';
import { num, withTx } from '../lib/db.js';
import { auditBusiness } from '../lib/audit.js';
import { changed } from '../live/index.js';
import { platformSettings } from '../lib/platform.js';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { AccessInput, ModulePricesInput, PaymentInput, PlanInput, PlatformSettingsInput } from './billing.schema.js';
import type { BillingPayment, BillingPlan, ModulePrice, MySubscription, PlatformBilling, Quote, QuoteLine } from './billing.types.js';
import { billingUnitOf, billingUnits } from './billing.units.js';
import { DIRECTIONS } from '../../catalog/directions.js';
import { EXTRAS, extrasOf, priceKey } from '../lib/extras.js';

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
    quote: u.businessId ? await businessQuote(u.businessId) : emptyQuote(settings.yearMonths),
  };
}

export async function platformBilling(): Promise<PlatformBilling> {
  return { settings: await platformSettings(), plans: await plans(false), prices: await modulePrices() };
}

/* ---------- Цена по модулям (шаг 9) ---------- */

const emptyQuote = (yearMonths: number): Quote => ({ priced: false, lines: [], month: 0, year: 0, yearMonths });

/** Что продаётся: модули каталога, за ними — услуги за доплату */
const GOODS: Array<{ key: string; label: string }> = [...DIRECTIONS.map((d) => ({ key: d.key as string, label: d.label })), ...EXTRAS.map((e) => ({ key: priceKey(e.key), label: `Услуга: ${e.label.toLowerCase()}` }))];

/** Цены: каждый модуль и каждая услуга (даже без цены) — чтобы администратор видел весь список */
async function modulePrices(): Promise<ModulePrice[]> {
  const { rows } = await asSystem(() => query<{ module: string; price: string; unit_price: string; included_units: number }>('SELECT module, price, unit_price, included_units FROM billing_module_prices'));
  const by = new Map(rows.map((r) => [r.module, r]));
  return GOODS.map((d) => {
    const r = by.get(d.key);
    return { module: d.key, label: d.label, price: num(r?.price ?? 0), unitPrice: num(r?.unit_price ?? 0), includedUnits: r?.included_units ?? 0, unitLabel: billingUnitOf(d.key)?.label ?? '' };
  });
}

export async function saveModulePrices(b: ModulePricesInput): Promise<PlatformBilling> {
  const known = new Set(GOODS.map((d) => d.key));
  const units = new Set(billingUnits().map((u) => u.module));
  for (const p of b.prices) {
    if (!known.has(p.module)) throw new HttpError(400, `Неизвестный модуль «${p.module}»`, 'VALIDATION', 'prices');
    if (!units.has(p.module) && (p.unitPrice > 0 || p.includedUnits > 0)) throw new HttpError(400, 'У этого модуля нет единиц, за которые можно брать отдельно', 'VALIDATION', 'prices');
  }
  await asSystem(() =>
    withTx(async (client) => {
      for (const p of b.prices) {
        await client.query(
          `INSERT INTO billing_module_prices (module, price, unit_price, included_units) VALUES ($1, $2, $3, $4)
           ON CONFLICT (module) DO UPDATE SET price = $2, unit_price = $3, included_units = $4, updated_at = now()`,
          [p.module, p.price, p.unitPrice, p.includedUnits],
        );
      }
    }),
  );
  return platformBilling();
}

const fmtDay = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/**
 * Сколько бизнес платит в месяц: цена ядра + цены включённых модулей; за единицы сверх включённых — отдельно.
 * Модуль, включённый позже, первые дни бесплатен (настройка платформы). Цены не заданы — priced: false.
 */
export async function businessQuote(businessId: number, now = Date.now()): Promise<Quote> {
  const [settings, prices, bs, extras] = await Promise.all([
    platformSettings(),
    modulePrices(),
    asSystem(() => query<{ modules: string[]; module_since: Record<string, string> }>('SELECT modules, module_since FROM business_settings WHERE business_id = $1', [businessId])),
    extrasOf(businessId),
  ]);
  // Услуги считаются как модули без пробного срока: их подключают по договорённости
  const modules = [...(bs.rows[0]?.modules ?? []), ...extras.map(priceKey)];
  const since = bs.rows[0]?.module_since ?? {};
  const lines: QuoteLine[] = [{ title: 'Ядро Tillo', amount: settings.corePrice, note: 'клиенты, оплата, сотрудники, отчёты' }];
  for (const p of prices.filter((x) => modules.includes(x.module))) {
    if (p.price === 0 && p.unitPrice === 0) continue;
    const unit = billingUnitOf(p.module);
    const count = unit && (p.unitPrice > 0 || p.includedUnits > 0) ? await unit.count(businessId) : 0;
    const extra = Math.max(0, count - p.includedUnits);
    const full = p.price + extra * p.unitPrice;
    const notes: string[] = [];
    if (unit && p.unitPrice > 0) notes.push(`${count} ${unit.label}${p.includedUnits ? `, из них ${p.includedUnits} включено` : ''}`);
    const from = since[p.module] ? Date.parse(since[p.module]) : NaN;
    const trialEnd = Number.isFinite(from) ? from + settings.moduleTrialDays * 86_400_000 : 0;
    if (trialEnd > now) {
      notes.push(`пробный срок до ${fmtDay(new Date(trialEnd))}`);
      lines.push({ title: p.label, amount: 0, note: notes.join('; ') });
    } else {
      lines.push({ title: p.label, amount: full, note: notes.join('; ') });
    }
  }
  const month = lines.reduce((sum, l) => sum + l.amount, 0);
  const priced = settings.corePrice > 0 || prices.some((p) => modules.includes(p.module) && (p.price > 0 || p.unitPrice > 0));
  return { priced, lines: priced ? lines : [], month, year: month * settings.yearMonths, yearMonths: settings.yearMonths };
}

export async function savePlatformSettings(b: PlatformSettingsInput): Promise<PlatformBilling> {
  await asSystem(() =>
    query(
      `INSERT INTO platform_settings (id, signup_open, trial_days, grace_days, pay_contact, core_price, year_months, module_trial_days)
       VALUES (1, $1, $2, $3, $4, COALESCE($5, 0), COALESCE($6, 10), COALESCE($7, 14))
       ON CONFLICT (id) DO UPDATE SET signup_open = $1, trial_days = $2, grace_days = $3, pay_contact = $4,
         core_price = COALESCE($5, platform_settings.core_price), year_months = COALESCE($6, platform_settings.year_months),
         module_trial_days = COALESCE($7, platform_settings.module_trial_days), updated_at = now()`,
      [b.signupOpen, b.trialDays, b.graceDays, b.payContact, b.corePrice ?? null, b.yearMonths ?? null, b.moduleTrialDays ?? null],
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
      // Оплату вносит администратор системы — «Подписка» у владельца бизнеса обновится сама
      changed('billing', businessId);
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
      changed('billing', businessId);
    }),
  );
  return { ok: true };
}
