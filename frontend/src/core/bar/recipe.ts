import type { Product } from '../catalog/catalog.types';

/** Техкарта (состав блюда, материалы услуги) без разметки — общее для React и Solid */

/** Строка техкарты в форме: продукт и количество в его единицах остатка */
export interface RecipeLine {
  ingredientId: number;
  /** Строкой — пока вводят; граммы у весового продукта, штуки у остальных */
  qty: string;
}

/** Себестоимость строки: граммы × цена за кг / 1000 или штуки × цена */
export function lineCost(p: Pick<Product, 'byWeight' | 'costPrice'> | undefined, qty: number): number {
  if (!p || !qty) return 0;
  return p.byWeight ? (p.costPrice * qty) / 1000 : p.costPrice * qty;
}

export function recipeTotal(lines: RecipeLine[], products: Product[]): number {
  return Math.round(lines.reduce((s, l) => s + lineCost(products.find((p) => p.id === l.ingredientId), Number(l.qty) || 0), 0));
}

/** Что не так с техкартой — для подсказки под полем; пусто — всё верно */
export function recipeError(lines: RecipeLine[]): string | false {
  for (const l of lines) {
    const n = Number(l.qty);
    if (!Number.isInteger(n) || n < 1 || n > 1_000_000) return 'Укажите количество каждого продукта: целое число больше нуля';
  }
  return false;
}
