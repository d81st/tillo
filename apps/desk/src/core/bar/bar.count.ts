import { kgText } from '../../shared/format';
import type { StockCount, StockCountItem } from './bar.types';

/** Ревизия склада: расчёты без фреймворка — расхождение, его цена, подписи */

/** Деньги расхождения: штуки × цена закупки или граммы × цена за кг / 1000 */
export function diffCost(it: Pick<StockCountItem, 'byWeight' | 'costPrice'>, diff: number): number {
  return it.byWeight ? Math.round((it.costPrice * diff) / 1000) : it.costPrice * diff;
}

/** Расхождение товара: после проведения — записанное, до — «насчитали − ожидалось в момент подсчёта» */
export function itemDiff(it: StockCountItem): number | null {
  if (it.delta !== null) return it.delta;
  if (it.countedQty === null || it.expectedQty === null) return null;
  return it.countedQty - it.expectedQty;
}

export function diffText(it: Pick<StockCountItem, 'byWeight'>, diff: number): string {
  const sign = diff > 0 ? '+' : '−';
  const abs = Math.abs(diff);
  return `${sign}${it.byWeight ? `${kgText(abs)} кг` : abs}`;
}

export const placeName = (loc: StockCount['location']) => (loc === 'bar' ? 'бар' : 'склад');
