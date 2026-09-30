import type { Db } from './db.js';

export interface BusinessSettings {
  name: string;
  phone: string;
  address: string;
  openTime: string;
  closeTime: string;
  allowNegativeStock: boolean;
  telegramChatId: string;
}

export async function getSettings(db: Db): Promise<BusinessSettings> {
  const { rows } = await db.query(
    `SELECT name, phone, address, to_char(open_time, 'HH24:MI') AS open_time,
            to_char(close_time, 'HH24:MI') AS close_time, allow_negative_stock, telegram_chat_id
     FROM business_settings WHERE id = 1`,
  );
  const r = rows[0] ?? {};
  return {
    name: r.name ?? 'Game Club',
    phone: r.phone ?? '',
    address: r.address ?? '',
    openTime: r.open_time ?? '10:00',
    closeTime: r.close_time ?? '02:00',
    allowNegativeStock: !!r.allow_negative_stock,
    telegramChatId: r.telegram_chat_id ?? '',
  };
}
