import type { Product } from '../catalog/catalog.types';

/** Корзина плиток товаров (id товара → количество) и её строки — общие для React и Solid */
export type Cart = Record<number, number>;

export function cartLines(cart: Cart, products: Product[]) {
  return Object.entries(cart)
    .map(([id, qty]) => ({ product: products.find((p) => p.id === Number(id))!, qty }))
    .filter((l) => l.product && l.qty > 0);
}

export function cartTotal(cart: Cart, products: Product[]) {
  return cartLines(cart, products).reduce((s, l) => s + l.product.price * l.qty, 0);
}

export function addToCart(cart: Cart, p: Product, delta = 1): Cart {
  const next = { ...cart };
  const q = (next[p.id] ?? 0) + delta;
  if (q <= 0) delete next[p.id];
  else next[p.id] = Math.min(q, 99);
  return next;
}
