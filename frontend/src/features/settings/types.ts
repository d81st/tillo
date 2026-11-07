export interface BusinessSettings {
  name: string;
  phone: string;
  address: string;
  openTime: string;
  closeTime: string;
  allowNegativeStock: boolean;
  /** Владелец сам работает за кассой */
  ownerWorks?: boolean;
  /** Склад отдельно от бара */
  separateWarehouse: boolean;
  creditLimitNormal: number;
  creditLimitReliable: number;
  debtTermDays: number;
  debtReasons: string[];
  /** Брони: «опаздывает» и «не пришёл» — минут от начала; на сколько дней вперёд */
  bookingGraceMin: number;
  bookingNoShowMin: number;
  bookingDaysAhead: number;
  /** Старт с опозданием: не больше стольких минут; 0 — выключен */
  lateStartMaxMin: number;
  /** Чек-листы открытия и закрытия смены */
  checklistOpen: string[];
  checklistClose: string[];
  timezone?: string;
}

export interface Announcement {
  id: number;
  text: string;
  by: string | null;
  createdAt: string;
  expiresAt: string | null;
}
