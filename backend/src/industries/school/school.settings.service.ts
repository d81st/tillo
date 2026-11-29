import type { z } from 'zod';
import { query } from '../../db/pool.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { telegramBotUsername } from '../../core/telegram/index.js';
import type { settingsSchema } from './school.schema.js';

/** Настройки учебного центра: напоминание об оплате и сообщения о пропусках */
export interface SchoolSettings {
  /** Число месяца для напоминания должникам; 0 — не напоминать */
  remindDay: number;
  notifyAbsent: boolean;
  /** Бот, куда родитель подключает свой номер, — ссылка для рассылки родителям */
  botUsername: string | null;
}

export async function getSettings(): Promise<SchoolSettings> {
  const { rows } = await query<{ remind_day: number; notify_absent: boolean }>('SELECT remind_day, notify_absent FROM school_settings WHERE business_id = app_business_id()');
  return { remindDay: rows[0]?.remind_day ?? 5, notifyAbsent: rows[0]?.notify_absent ?? true, botUsername: telegramBotUsername() };
}

export async function saveSettings(d: z.infer<typeof settingsSchema>, userId: number): Promise<SchoolSettings> {
  await withTx(async (db) => {
    await db.query(
      `INSERT INTO school_settings (remind_day, notify_absent) VALUES ($1, $2)
       ON CONFLICT (business_id) DO UPDATE SET remind_day = EXCLUDED.remind_day, notify_absent = EXCLUDED.notify_absent, updated_at = now()`,
      [d.remindDay, d.notifyAbsent],
    );
    await audit(db, userId, 'school.settings', 'school_settings', null, null, d);
  });
  return getSettings();
}
