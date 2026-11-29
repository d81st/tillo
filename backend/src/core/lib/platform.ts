import { asSystem, query } from '../../db/pool.js';

/** Настройки платформы (одна строка): регистрация, пробный период, льготные дни, как оплатить */
export interface PlatformSettings {
  signupOpen: boolean;
  trialDays: number;
  graceDays: number;
  payContact: string;
}

export async function platformSettings(): Promise<PlatformSettings> {
  const { rows } = await asSystem(() =>
    query<{ signup_open: boolean; trial_days: number; grace_days: number; pay_contact: string }>(
      'SELECT signup_open, trial_days, grace_days, pay_contact FROM platform_settings WHERE id = 1',
    ),
  );
  const r = rows[0];
  return { signupOpen: r?.signup_open ?? false, trialDays: r?.trial_days ?? 14, graceDays: r?.grace_days ?? 3, payContact: r?.pay_contact ?? '' };
}
