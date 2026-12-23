/**
 * Гостиница — один файл типов на сервер и экран (учебник, глава 17): номера с бронями и проживанием, счёт за ночи,
 * мини-бар, сезонные цены. Даты заезда и выезда — дни гостиницы строкой ГГГГ-ММ-ДД.
 */

export interface Stay {
  id: number;
  guestName: string;
  /** Гость из справочника — для бонусов */
  customerId?: number | null;
  phone: string;
  passport: string;
  arrivesOn: string;
  departsOn: string;
  nightlyRate: number;
  weekendRate: number | null;
  /** unpaid — уехал, а оплату выезда отменили: счёт ждёт оплаты, номер уже не его */
  status: 'booked' | 'in_house' | 'unpaid';
  note: string;
  nights: number;
  weekendNights: number;
  amount: number;
  extras: number;
  prepaid: number;
  due: number;
  /** Счёт при выезде сегодня: ночи по сегодняшнюю дату, к оплате или к возврату предоплаты */
  checkout: { nights: number; amount: number; due: number; refund: number };
}

export interface StayCharge {
  id: number;
  productId: number;
  name: string;
  price: number;
  qty: number;
  createdAt: string;
}

export interface Room {
  id: number;
  name: string;
  floor: string;
  beds: number;
  nightlyRate: number;
  weekendRate: number | null;
  status: 'free' | 'occupied' | 'dirty' | 'closed';
  stays: Stay[];
}

/** Уехал, а счёт не оплачен: оплату выезда отменили */
interface UnpaidStay extends Stay {
  roomName: string;
  /** Номер ещё не отдали другим — гостя можно вернуть в него (выселили по ошибке) */
  roomFree: boolean;
}

/** Выехал в этой смене: пока её не сдали, оплату можно отменить */
export interface LeftStay {
  id: number;
  guestName: string;
  roomName: string;
  total: number;
  method: string | null;
  at: Date;
}

export interface Board {
  today: string;
  arrivals: number;
  inHouse: number;
  departures: number;
  rooms: Room[];
  unpaid: UnpaidStay[];
  left: LeftStay[];
}

/** Сезон: своя цена ночи на свои даты (цена уже созданной брони не меняется) */
export interface Season {
  id: number;
  name: string;
  startsOn: string;
  endsOn: string;
  nightlyRate: number;
  weekendRate: number | null;
  isActive: boolean;
}
