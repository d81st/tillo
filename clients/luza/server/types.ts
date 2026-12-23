/** Что сайт отдаёт браузеру гостя. Имён, телефонов и денег клуба здесь нет */

export type Kind = 'table' | 'console';

export interface HallTable {
  id: number;
  /** Номер шара */
  no: number;
  name: string;
  zone: string;
  kind: Kind;
  price: number;
  free: boolean;
  /** Когда освободится, если известно */
  freeAt: string | null;
}

export interface Hall {
  phone: string;
  address: string;
  open: string;
  close: string;
  tables: HallTable[];
  /** Дни, на которые можно записаться */
  days: string[];
  rates: Array<{ name: string; zone: string | null; from: string; to: string; days: number; price: number }>;
  packages: Array<{ name: string; zone: string | null; price: number }>;
  bar: Array<{ name: string; price: number }>;
}

/** Начало брони и сколько часов от него свободно */
export interface Slot {
  at: string;
  hours: number;
}
