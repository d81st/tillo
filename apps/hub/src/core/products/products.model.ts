import { HttpError } from '../../middleware/errors.js';
import type { Db } from '../lib/db.js';
import { watches, type AuthUser } from '../../middleware/auth.js';

/** Владелец задаёт цены и справочник, но товар не двигает: приход, списание и пересчёт делают сотрудники */
export function ownerHandsOff(user: AuthUser): void {
  if (watches(user)) {
    throw new HttpError(403, 'Приход, списание и пересчёт товара делают администратор и кассиры — владелец смотрит их в истории и аудите', 'OWNER_HANDS_OFF');
  }
}

export const UNITS = ['pcs', 'l', 'kg', 'portion'] as const;

/** Количество для сообщений: «3» или «1,25 кг» */
export function qtyText(qty: number, byWeight: boolean): string {
  return byWeight ? `${(qty / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 })} кг` : String(qty);
}

/** Сумма строки: штуки × цена или граммы × цена за кг / 1000 (до сума) */
export function lineAmount(price: number, qty: number, byWeight: boolean): number {
  return byWeight ? Math.round((price * qty) / 1000) : price * qty;
}

/** Штрихкод уже у другого продаваемого товара — понятная ошибка под полем вместо сбоя базы */
export async function assertBarcodeFree(db: Db, barcode: string, exceptId?: number) {
  if (!barcode) return;
  const { rows } = await db.query<{ name: string }>(
    'SELECT name FROM products WHERE barcode = $1 AND is_active AND ($2::int IS NULL OR id <> $2) LIMIT 1',
    [barcode, exceptId ?? null],
  );
  if (rows[0]) throw new HttpError(409, `Этот штрихкод уже у товара «${rows[0].name}»`, 'DUPLICATE', 'barcode');
}

/** Товар в списках кассы и склада — как его отдаёт сервер; экран берёт этот тип из функций `rpc.products.*` */
export interface ProductView {
  id: number;
  name: string;
  price: number;
  category: string;
  isActive: boolean;
  sortOrder: number;
  costPrice: number;
  /** Остаток на баре — с него продают */
  stockQty: number;
  /** На складе (если клуб ведёт склад отдельно от бара) */
  warehouseQty: number;
  lowStockThreshold: number;
  unit: (typeof UNITS)[number];
  /** На вес: цена и себестоимость за кг, остатки — в граммах */
  byWeight: boolean;
  trackStock: boolean;
  barcode: string;
  /** Код ИКПУ для фискального чека; пусто — ещё не заполнен */
  ikpu: string;
  isPinned: boolean;
  /** false — сырьё для техкарт: на складе есть, на экранах продажи нет */
  forSale: boolean;
  /** Общий каталог группы бизнесов: товар связан с карточкой группы */
  inGroupCatalog: boolean;
  /** Своя цена в этом бизнесе (цена группы на него не действует) */
  ownPrice: boolean;
  lowStock: boolean;
  outOfStock: boolean;
}

export function productView(r: Record<string, unknown>): ProductView {
  const stock = Number(r.stock_qty);
  const threshold = Number(r.low_stock_threshold);
  return {
    id: r.id as number,
    name: r.name as string,
    price: r.price as number,
    category: r.category as string,
    isActive: r.is_active as boolean,
    sortOrder: r.sort_order as number,
    costPrice: Number(r.cost_price ?? 0),
    stockQty: stock,
    // На складе (если клуб ведёт склад отдельно от бара); продают только с бара
    warehouseQty: Number(r.warehouse_qty ?? 0),
    lowStockThreshold: threshold,
    unit: r.unit as ProductView['unit'],
    // На вес: цена за кг, остаток в граммах
    byWeight: !!r.by_weight,
    trackStock: r.track_stock as boolean,
    barcode: (r.barcode as string) ?? '',
    ikpu: (r.ikpu as string) ?? '',
    isPinned: r.is_pinned as boolean,
    // Сырьё для техкарт: на складе есть, на экранах продажи — нет
    forSale: r.for_sale !== false,
    // Общий каталог группы: товар связан с карточкой группы; ownPrice — своя цена в этом бизнесе
    inGroupCatalog: !!r.card_id,
    ownPrice: !!r.own_price,
    lowStock: !!r.track_stock && stock <= threshold,
    outOfStock: !!r.track_stock && stock <= 0,
  };
}

export const PRODUCT_COLS = `id, name, price, category, is_active, sort_order, cost_price, stock_qty, warehouse_qty,
  low_stock_threshold, unit, track_stock, barcode, ikpu, is_pinned, by_weight, for_sale, card_id, own_price`;

export interface ProductOption {
  id: number;
  kind: 'one' | 'add';
  group: string;
  name: string;
  priceDelta: number;
}

/** Варианты и добавки блюд (кафе) — одним запросом для всего меню */
export async function optionsByProduct(db: Db): Promise<Map<number, ProductOption[]>> {
  const { rows } = await db.query<{ id: number; product_id: number; kind: 'one' | 'add'; group_name: string; name: string; price_delta: number }>(
    'SELECT id, product_id, kind, group_name, name, price_delta FROM product_options WHERE is_active ORDER BY product_id, sort_order, id',
  );
  const out = new Map<number, ProductOption[]>();
  for (const r of rows) {
    const list = out.get(r.product_id) ?? [];
    list.push({ id: r.id, kind: r.kind, group: r.group_name, name: r.name, priceDelta: r.price_delta });
    out.set(r.product_id, list);
  }
  return out;
}
