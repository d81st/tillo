import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { audit } from '../../core/lib/audit.js';
import { telegramBotUsername } from '../../core/telegram/index.js';
import { updateSalonSettingsSchema } from './salon.settings.schema.js';
import type { AuthUser } from '../../middleware/auth.js';

/* ============================== Настройки записи ============================== */

async function salonSettings() {
  const { rows } = await query<{ salon_online_booking: boolean; salon_remind_min: number; salon_days_ahead: number; modules: string[] }>(
    `SELECT salon_online_booking, salon_remind_min, salon_days_ahead, modules FROM business_settings WHERE business_id = app_business_id()`,
  );
  const r = rows[0];
  const bot = telegramBotUsername();
  return {
    onlineBooking: !!r?.salon_online_booking,
    remindMin: r?.salon_remind_min ?? 120,
    daysAhead: r?.salon_days_ahead ?? 14,
    telegramModule: !!r?.modules?.includes('telegram'),
    botConfigured: !!bot,
    // Ссылка для клиентов: открывает бота сразу на записи в этот салон
    bookingLink: bot ? `https://t.me/${bot}?start=s${(await query<{ id: number }>('SELECT app_business_id() AS id')).rows[0].id}` : null,
  };
}

export async function getSalonSettings() {
  return (await salonSettings());
}

export async function updateSalonSettings(b: z.infer<typeof updateSalonSettingsSchema>, user: AuthUser) {
  const old = await salonSettings();
  await query(
    `UPDATE business_settings SET salon_online_booking = $1, salon_remind_min = $2, salon_days_ahead = $3, updated_at = now()
     WHERE business_id = app_business_id()`,
    [b.onlineBooking, b.remindMin, b.daysAhead],
  );
  await audit(pool, user.id, 'salon.settings', 'business', user.businessId,
    { onlineBooking: old.onlineBooking, remindMin: old.remindMin, daysAhead: old.daysAhead }, b);
  return (await salonSettings());
}
