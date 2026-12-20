import type { Db } from './db.js';
import { INDUSTRIES, type Industry } from '../../catalog/directions.js';

export { INDUSTRIES };

/** Автовыход сотрудников при простое, минут; 0 — выключен. Один список на схему входа и тип настроек */
export const IDLE_LOGOUT_MIN = [0, 15, 30, 60] as const;
type IdleLogoutMin = (typeof IDLE_LOGOUT_MIN)[number];

export interface BusinessSettings {
  name: string;
  phone: string;
  address: string;
  openTime: string;
  closeTime: string;
  allowNegativeStock: boolean;
  /** Склад отдельно от бара: продают только с бара, на бар выдают со склада */
  separateWarehouse: boolean;
  /** Отрасль: подписи на экране («стол», «мастер») и стартовый набор модулей */
  industry: Industry;
  /** Лимит долга «Обычного» клиента и «Надёжного» (если у клиента нет личного) */
  creditLimitNormal: number;
  creditLimitReliable: number;
  /** Срок возврата по умолчанию, дней */
  debtTermDays: number;
  /** Быстрые причины долга */
  debtReasons: string[];
  /** Брони: через сколько минут после начала «опаздывает», когда «не пришёл», на сколько дней вперёд */
  bookingGraceMin: number;
  bookingNoShowMin: number;
  bookingDaysAhead: number;
  /** Старт с опозданием: не больше стольких минут «задним числом»; 0 — выключен */
  lateStartMaxMin: number;
  /** Чек-листы открытия и закрытия смены: пункты задаёт владелец */
  checklistOpen: string[];
  checklistClose: string[];
  /** Владелец сам работает за кассой: открывает смену, продаёт, принимает оплату */
  /** Автовыход сотрудников при простое, минут; 0 — выключен */
  idleLogoutMin: IdleLogoutMin;
}

export async function getSettings(db: Db): Promise<BusinessSettings> {
  const { rows } = await db.query(
    `SELECT name, phone, address, to_char(open_time, 'HH24:MI') AS open_time,
            to_char(close_time, 'HH24:MI') AS close_time, allow_negative_stock, separate_warehouse, industry,
            credit_limit_normal, credit_limit_reliable, debt_term_days, debt_reasons,
            booking_grace_min, booking_noshow_min, booking_days_ahead, late_start_max_min,
            checklist_open, checklist_close, idle_logout_min
     FROM business_settings WHERE business_id = app_business_id()`,
  );
  const r = rows[0] ?? {};
  return {
    name: r.name ?? 'Мой бизнес',
    phone: r.phone ?? '',
    address: r.address ?? '',
    openTime: r.open_time ?? '10:00',
    closeTime: r.close_time ?? '02:00',
    allowNegativeStock: !!r.allow_negative_stock,
    separateWarehouse: !!r.separate_warehouse,
    industry: (r.industry ?? 'game_club') as Industry,
    creditLimitNormal: Number(r.credit_limit_normal ?? 50000),
    creditLimitReliable: Number(r.credit_limit_reliable ?? 200000),
    debtTermDays: Number(r.debt_term_days ?? 14),
    debtReasons: r.debt_reasons ?? ['Игра', 'Бар', 'Другое'],
    bookingGraceMin: Number(r.booking_grace_min ?? 15),
    bookingNoShowMin: Number(r.booking_noshow_min ?? 30),
    bookingDaysAhead: Number(r.booking_days_ahead ?? 30),
    lateStartMaxMin: Number(r.late_start_max_min ?? 30),
    checklistOpen: r.checklist_open ?? [],
    checklistClose: r.checklist_close ?? [],
    // Пишется только через схему настроек (IDLE_LOGOUT_MIN) — другого значения в базе нет
    idleLogoutMin: Number(r.idle_logout_min ?? 0) as IdleLogoutMin,
  };
}
