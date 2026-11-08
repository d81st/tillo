import type { MethodLabel } from '../../shared/types';

/** Вариант или добавка блюда (кафе) */
export interface ProductOption {
  id: number;
  kind: 'one' | 'add';
  group: string;
  name: string;
  priceDelta: number;
}

export interface Product {
  id: number;
  name: string;
  price: number;
  /** Кафе: варианты и добавки блюда */
  options?: ProductOption[];
  category: string;
  isActive: boolean;
  sortOrder: number;
  costPrice: number;
  /** Остаток на баре — с него продают */
  stockQty: number;
  /** На складе (если клуб ведёт склад отдельно от бара) */
  warehouseQty: number;
  lowStockThreshold: number;
  unit: 'pcs' | 'l' | 'kg' | 'portion';
  /** На вес: цена и себестоимость за кг, остатки (stockQty, warehouseQty, порог) — в граммах */
  byWeight?: boolean;
  trackStock: boolean;
  barcode: string;
  isPinned: boolean;
  lowStock: boolean;
  outOfStock: boolean;
}

export interface SaleRow {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: MethodLabel | null;
  sessionId: number | null;
  stationName: string | null;
  customerName: string | null;
  note: string;
  createdBy: string;
  createdById: number;
  editable: boolean;
  /** Сколько вернули покупателю по чеку */
  returned?: number;
  /** qtyUnit 1000 — товар на вес, qty в граммах */
  items: Array<{ name: string; qty: number; amount: number; qtyUnit?: number }>;
}

/** Чек для возврата */
export interface ReturnInfo {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: string | null;
  /** Почему возврат нельзя оформить (null — можно) */
  blocker: string | null;
  items: Array<{ id: number; productId: number; name: string; qty: number; qtyUnit: number; amount: number; returnedQty: number; refunded: number }>;
  returns: Array<{ id: number; createdAt: string; total: number; method: 'cash' | 'card'; reason: string; by: string | null }>;
}

export interface ReturnableSale {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: string | null;
  createdBy: string;
  returned: number;
  items: Array<{ name: string; qty: number; qtyUnit: number }>;
}
