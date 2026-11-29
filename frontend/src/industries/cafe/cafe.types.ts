/* ============================== Кафе ============================== */

export interface CafeTable {
  id: number;
  name: string;
  zone: string;
  seats: number;
  sortOrder: number;
  isActive: boolean;
}

export type CafeItemStatus = 'new' | 'sent' | 'cooking' | 'ready' | 'served' | 'cancelled';

export interface CafeItem {
  id: number;
  productId: number;
  name: string;
  /** Выбранные варианты и добавки — снимок на момент заказа */
  options: Array<{ id: number; group: string; name: string; priceDelta: number }>;
  price: number;
  qty: number;
  note: string;
  status: CafeItemStatus;
  cancelReason: string;
  createdAt: string;
  sentAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
}

export interface CafeOrder {
  id: number;
  tableId: number | null;
  tableName: string | null;
  status: 'open' | 'paid' | 'cancelled';
  guests: number;
  label: string;
  note: string;
  waiterId: number | null;
  waiterName: string | null;
  openedAt: string;
  closedAt: string | null;
  items: CafeItem[];
  total: number;
  newCount: number;
  readyCount: number;
  discountAmount: number;
  serviceAmount: number;
  cancelReason: string;
}

export interface KitchenItem {
  id: number;
  orderId: number;
  name: string;
  qty: number;
  note: string;
  options: string[];
  status: 'sent' | 'cooking' | 'ready';
  sentAt: string;
  cookingAt: string | null;
  readyAt: string | null;
  tableName: string | null;
  label: string;
  waiterName: string | null;
}

/** Бронь стола */
export interface Reservation {
  id: number;
  tableId: number | null;
  tableName: string | null;
  customerId: number;
  customerName: string;
  customerPhone: string;
  guests: number;
  startsAt: string;
  endsAt: string;
  minutes: number;
  note: string;
  status: 'booked' | 'arrived' | 'cancelled' | 'no_show';
  orderId: number | null;
  cancelReason: string;
}
