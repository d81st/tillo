import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { telegramBotUsername } from '../../lib/telegram.js';

export const settingsRouter = Router();

/* ============================== Настройки записи ============================== */

async function salonSettings() {
  const { rows } = await query<{ salon_online_booking: boolean; salon_remind_min: number; salon_days_ahead: number; modules: string[] }>(
    `SELECT salon_online_booking, salon_remind_min, salon_days_ahead, modules FROM business_settings WHERE club_id = app_club_id()`,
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
    bookingLink: bot ? `https://t.me/${bot}?start=s${(await query<{ id: number }>('SELECT app_club_id() AS id')).rows[0].id}` : null,
  };
}

settingsRouter.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    res.json(await salonSettings());
  }),
);

settingsRouter.put(
  '/settings',
  requirePerm('settings.manage', 'services.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        onlineBooking: z.boolean(),
        remindMin: z.union([z.literal(0), z.literal(60), z.literal(120), z.literal(180), z.literal(1440)]),
        daysAhead: z.number().int().min(1, 'От 1 дня').max(60, 'Не больше 60 дней'),
      }),
      req.body,
    );
    const old = await salonSettings();
    await query(
      `UPDATE business_settings SET salon_online_booking = $1, salon_remind_min = $2, salon_days_ahead = $3, updated_at = now()
       WHERE club_id = app_club_id()`,
      [b.onlineBooking, b.remindMin, b.daysAhead],
    );
    await audit(pool, req.user!.id, 'salon.settings', 'business', req.user!.clubId,
      { onlineBooking: old.onlineBooking, remindMin: old.remindMin, daysAhead: old.daysAhead }, b);
    res.json(await salonSettings());
  }),
);
