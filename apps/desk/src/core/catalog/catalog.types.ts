import type { MethodLabel } from '../../shared/types';

/** Вариант или добавка блюда (кафе) */
export interface ProductOption {
  id: number;
  kind: 'one' | 'add';
  group: string;
  name: string;
  priceDelta: number;
}

/** Продукт в техкарте блюда: количество — в единицах остатка продукта (граммы у весового, штуки у остальных) */
export interface RecipeItem {
  ingredientId: number;
  name: string;
  qty: number;
  byWeight: boolean;
  costPrice: number;
  stockQty: number;
}

export interface Recipe {
  items: RecipeItem[];
  /** Себестоимость порции по сегодняшним ценам продуктов */
  cost: number;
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
  /** Код ИКПУ для будущего фискального чека. Пусто — ещё не заполнен. */
  ikpu?: string;
  isPinned: boolean;
  /** false — сырьё для техкарт: на складе есть, на экранах продажи нет */
  forSale?: boolean;
  /** Блюдо по техкарте: продажа списывает продукты; своего остатка нет */
  recipe?: Recipe | null;
  lowStock: boolean;
  outOfStock: boolean;
  /** Общий каталог группы бизнесов: товар связан с карточкой группы */
  inGroupCatalog?: boolean;
  /** Своя цена в этом бизнесе (цена группы на него не действует) */
  ownPrice?: boolean;
  /** Цена карточки группы */
  groupPrice?: number | null;
}

export interface SaleRow {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: MethodLabel | null;
  /** Чек отрасли, куда положен товар (стол клуба, визит салона), и его имя («PS 1») */
  ref: { type: string; id: number } | null;
  refLabel: string | null;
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
