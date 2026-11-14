/**
 * Подписка бизнеса на Tillo. Состояние считается из строки бизнеса:
 * «без ограничения» → оплачено → пробный период → льготные дни → только просмотр.
 * После окончания данные остаются видны, но менять их нельзя — пока подписку не продлят.
 */
export type SubscriptionState = 'free' | 'paid' | 'trial' | 'grace' | 'expired';

export interface Subscription {
  state: SubscriptionState;
  /** Конец оплаченного или пробного периода; у «без ограничения» — null */
  until: Date | null;
  /** Сколько полных и неполных дней осталось работать (для льготных дней — до режима «только просмотр») */
  daysLeft: number | null;
  /** Только просмотр: изменения сервер не принимает */
  readOnly: boolean;
  planName: string | null;
}

export interface SubscriptionRow {
  billing_free: boolean | null;
  trial_until: Date | string | null;
  paid_until: Date | string | null;
  plan_name?: string | null;
}

const DAY = 86_400_000;
const time = (v: Date | string | null) => (v ? new Date(v).getTime() : 0);

export function subscriptionOf(row: SubscriptionRow, graceDays: number, now = Date.now()): Subscription {
  const planName = row.plan_name ?? null;
  if (row.billing_free) return { state: 'free', until: null, daysLeft: null, readOnly: false, planName };
  const paid = time(row.paid_until);
  const trial = time(row.trial_until);
  const left = (t: number) => Math.max(1, Math.ceil((t - now) / DAY));
  if (paid > now) return { state: 'paid', until: new Date(paid), daysLeft: left(paid), readOnly: false, planName };
  if (trial > now) return { state: 'trial', until: new Date(trial), daysLeft: left(trial), readOnly: false, planName };
  const end = Math.max(paid, trial);
  const graceEnd = end + graceDays * DAY;
  if (end && graceEnd > now) return { state: 'grace', until: new Date(end), daysLeft: left(graceEnd), readOnly: false, planName };
  return { state: 'expired', until: end ? new Date(end) : null, daysLeft: 0, readOnly: true, planName };
}

/** Запасное значение льготных дней, если строки настроек платформы нет */
export const DEFAULT_GRACE_DAYS = 3;
