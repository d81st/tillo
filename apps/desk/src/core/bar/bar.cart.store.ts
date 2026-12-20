import type { Product } from '../catalog/catalog.types';
import { lineAmount } from '../../shared/format';

/**
 * Общая корзина бара («в общую кассу»), без фреймворка: одна на «Бар», «Быструю продажу» на пульте и счётчик в меню.
 * Живёт вне страниц и хранится в браузере для каждого сотрудника — не пропадает при переходе между разделами,
 * перезагрузке или закрытии вкладки. Вторая вкладка того же сотрудника видит перемены сразу (событие storage).
 */
export interface CartItem {
  id: number;
  name: string;
  price: number;
  qty: number;
  trackStock: boolean;
  stockQty: number;
  /** На вес: qty — граммы, price — за кг */
  byWeight?: boolean;
}
export type CartItems = Record<number, CartItem>;

const MAX_QTY = 99;
/** На вес — до 100 кг за раз (граммы) */
const MAX_GRAMS = 100_000;
const maxOf = (p: { byWeight?: boolean }) => (p.byWeight ? MAX_GRAMS : MAX_QTY);
let owner: string | null = null;
let items: CartItems = {};
const listeners = new Set<() => void>();

const keyOf = (userKey: string) => `tillo:bar-cart:${userKey}`;
const notify = () => listeners.forEach((fn) => fn());

function read(userKey: string): CartItems {
  try {
    const raw = JSON.parse(localStorage.getItem(keyOf(userKey)) ?? '{}') as CartItems;
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

/** Чья корзина: сотрудник сменился — подгрузить его (без оповещения: вызывают при отрисовке) */
export function useCartOwner(userKey: string) {
  if (owner === userKey) return;
  owner = userKey;
  items = read(userKey);
}

function commit(next: CartItems) {
  items = next;
  try {
    if (owner) {
      if (Object.keys(next).length) localStorage.setItem(keyOf(owner), JSON.stringify(next));
      else localStorage.removeItem(keyOf(owner));
    }
  } catch {
    /* хранилище недоступно — корзина живёт до перезагрузки */
  }
  notify();
}

if (typeof window !== 'undefined') {
  // Другая вкладка поменяла корзину этого же сотрудника
  window.addEventListener('storage', (e) => {
    if (!owner || e.key !== keyOf(owner)) return;
    items = read(owner);
    notify();
  });
}

export function subscribeCart(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export const cartSnapshot = () => items;

/** Сколько ещё можно положить: со складом — не больше остатка */
export function canAdd(p: Pick<CartItem, 'trackStock' | 'stockQty' | 'byWeight'>, inCart: number) {
  return inCart < maxOf(p) && (!p.trackStock || p.stockQty - inCart > 0);
}

/** +1 / −1 (или любое delta); цена и остаток обновляются из свежих данных товара */
export function cartAdd(p: Product | CartItem, delta = 1) {
  const cur = items[p.id];
  const qty = Math.min(maxOf(p), (cur?.qty ?? 0) + delta);
  const next = { ...items };
  if (qty <= 0) delete next[p.id];
  else next[p.id] = { id: p.id, name: p.name, price: p.price, trackStock: p.trackStock, stockQty: p.stockQty, byWeight: !!p.byWeight, qty };
  commit(next);
}
/** Задать количество целиком (вес в граммах); 0 — убрать из корзины */
export const cartSet = (p: Product | CartItem, qty: number) => cartAdd(p, qty - (items[p.id]?.qty ?? 0));
export const cartClear = () => commit({});

/** Свежие цены и остатки из списка товаров: корзина могла пролежать какое-то время */
export function cartSync(products: Product[]) {
  let changed = false;
  const next = { ...items };
  for (const l of Object.values(items)) {
    const p = products.find((x) => x.id === l.id);
    if (!p) continue;
    if (p.price !== l.price || p.stockQty !== l.stockQty || p.name !== l.name || p.trackStock !== l.trackStock || !!p.byWeight !== !!l.byWeight) {
      // Товар перевели на вес или обратно — старое количество уже не в тех единицах
      if (!!p.byWeight !== !!l.byWeight) {
        delete next[l.id];
        changed = true;
        continue;
      }
      next[l.id] = { ...l, name: p.name, price: p.price, trackStock: p.trackStock, stockQty: p.stockQty };
      changed = true;
    }
  }
  if (changed) commit(next);
}

/** Строки, количества для плиток, счётчик и сумма */
export function cartView(snapshot: CartItems) {
  const lines = Object.values(snapshot).filter((l) => l.qty > 0);
  return {
    /** id товара → количество (для плиток) */
    qty: Object.fromEntries(lines.map((l) => [l.id, l.qty])) as Record<number, number>,
    lines,
    // Весовая позиция — одна штука в счётчике
    count: lines.reduce((s, l) => s + (l.byWeight ? 1 : l.qty), 0),
    total: lines.reduce((s, l) => s + lineAmount(l.price, l.qty, l.byWeight), 0),
  };
}
