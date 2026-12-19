/** Ревизия склада: документ пересчёта бара или склада */
export interface StockCount {
  id: number;
  status: 'open' | 'done' | 'cancelled';
  location: 'bar' | 'warehouse';
  category: string;
  note: string;
  createdAt: string;
  createdBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  itemsTotal: number;
  countedItems: number;
  changedItems: number;
  /** Недостача и излишек по цене закупки — после проведения */
  shortageCost: number;
  surplusCost: number;
}

/** Товар ревизии: остаток системы сейчас, что ожидалось в момент подсчёта и что насчитали */
export interface StockCountItem {
  productId: number;
  name: string;
  category: string;
  barcode: string;
  unit: string;
  byWeight: boolean;
  costPrice: number;
  systemQty: number;
  expectedQty: number | null;
  countedQty: number | null;
  countedAt: string | null;
  countedBy: string | null;
  /** Расхождение, записанное при проведении */
  delta: number | null;
}

export interface StockCountDetail extends StockCount {
  items: StockCountItem[];
}
