/**
 * Кафе — один файл типов на сервер и экран (учебник, глава 15): столы, заказы с позициями, кухня, брони, официанты,
 * меню для гостя. Время — строкой ISO (как в ответах адресов, от которых экраны считают «N мин назад»).
 */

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

/** Зал: столы, открытые заказы, процент обслуживания и ближайшие брони */
export interface CafeBoard {
  tables: CafeTable[];
  orders: CafeOrder[];
  servicePct: number;
  reservations: Reservation[];
}

export interface WaiterRow {
  userId: number;
  name: string;
  role: string;
  isActive: boolean;
  orders: number;
  guests: number;
  revenue: number;
  avgCheck: number;
  tips: number;
  tipsOwed: number;
  openOrders: number;
}

/** Официанты за период: заказы, гости, выручка, средний чек и чаевые (заработано и ещё не выдано) */
export interface WaitersReport {
  from: string;
  to: string;
  rows: WaiterRow[];
  totals: { orders: number; guests: number; revenue: number; tips: number; tipsOwed: number };
}

export interface GuestMenuItem {
  id: number;
  name: string;
  price: number;
  options: Array<{ group: string; kind: 'one' | 'add'; name: string; priceDelta: number }>;
}

/** Меню для гостя по QR: только то, что продаётся, по категориям */
export interface GuestMenu {
  business: string;
  /** Фирменный стиль бизнеса: цвет и логотип; услуга не подключена — null */
  brand: { color: string; logo: string | null } | null;
  table: string | null;
  servicePct: number;
  categories: Array<{ name: string; items: GuestMenuItem[] }>;
}
