import { asSystem, query } from '../../db/pool.js';

/** Настройки платформы (одна строка): регистрация, пробный период, льготные дни, как оплатить */
export interface PlatformSettings {
  signupOpen: boolean;
  trialDays: number;
  graceDays: number;
  payContact: string;
  /** Цена ядра в месяц (подписка по модулям), сум; 0 — цены не заданы */
  corePrice: number;
  /** Сколько месяцев в цене года вперёд (10 = «год за 10 месяцев») */
  yearMonths: number;
  /** Первые дни модуля, включённого позже, бесплатны */
  moduleTrialDays: number;
}

export async function platformSettings(): Promise<PlatformSettings> {
  const { rows } = await asSystem(() =>
    query<{ signup_open: boolean; trial_days: number; grace_days: number; pay_contact: string; core_price: string; year_months: number; module_trial_days: number }>(
      'SELECT signup_open, trial_days, grace_days, pay_contact, core_price, year_months, module_trial_days FROM platform_settings WHERE id = 1',
    ),
  );
  const r = rows[0];
  return { signupOpen: r?.signup_open ?? false, trialDays: r?.trial_days ?? 14, graceDays: r?.grace_days ?? 3, payContact: r?.pay_contact ?? '',
    corePrice: Number(r?.core_price ?? 0),
    yearMonths: r?.year_months ?? 10,
    moduleTrialDays: r?.module_trial_days ?? 14,
  };
}
