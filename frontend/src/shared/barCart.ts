import { useCallback, useSyncExternalStore } from 'react';
import { useAuth } from './auth';
import type { Product } from './types';

/**
 * Общая корзина бара («в общую кассу»): одна на «Бар» и «Быструю продажу» на пульте.
 * Живёт вне страниц и хранится в браузере для каждого сотрудника — не пропадает
 * при переходе между разделами, перезагрузке или закрытии вкладки.
 */
export interface CartItem {
  id: number;
  name: string;
  price: number;
  qty: number;
  trackStock: boolean;
  stockQty: number;
}
type Items = Record<number, CartItem>;

const MAX_QTY = 99;
let owner: string | null = null;
let items: Items = {};
const listeners = new Set<() => void>();

const keyOf = (userId: number | string) => `tillo:bar-cart:${userId}`;

function load(userKey: string) {
  if (owner === userKey) return;
  owner = userKey;
  try {
    const raw = JSON.parse(localStorage.getItem(keyOf(userKey)) ?? '{}') as Items;
    items = raw && typeof raw === 'object' ? raw : {};
  } catch {
    items = {};
  }
}

function commit(next: Items) {
  items = next;
  try {
    if (owner) {
      if (Object.keys(next).length) localStorage.setItem(keyOf(owner), JSON.stringify(next));
      else localStorage.removeItem(keyOf(owner));
    }
  } catch {
    /* хранилище недоступно — корзина живёт до перезагрузки */
  }
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Сколько ещё можно положить: со складом — не больше остатка */
export function canAdd(p: Pick<Product, 'trackStock' | 'stockQty'>, inCart: number) {
  return inCart < MAX_QTY && (!p.trackStock || p.stockQty - inCart > 0);
}

export function useBarCart() {
  const { user } = useAuth();
  load(String(user?.id ?? 'anon'));
  const snapshot = useSyncExternalStore(subscribe, () => items);

  /** +1 / −1 (или любое delta); цена и остаток обновляются из свежих данных товара */
  const add = useCallback((p: Product | CartItem, delta = 1) => {
    const cur = items[p.id];
    const qty = Math.min(MAX_QTY, (cur?.qty ?? 0) + delta);
    const next = { ...items };
    if (qty <= 0) delete next[p.id];
    else next[p.id] = { id: p.id, name: p.name, price: p.price, trackStock: p.trackStock, stockQty: p.stockQty, qty };
    commit(next);
  }, []);
  const clear = useCallback(() => commit({}), []);
  /** Свежие цены и остатки из списка товаров: корзина могла пролежать какое-то время */
  const sync = useCallback((products: Product[]) => {
    let changed = false;
    const next = { ...items };
    for (const l of Object.values(items)) {
      const p = products.find((x) => x.id === l.id);
      if (!p) continue;
      if (p.price !== l.price || p.stockQty !== l.stockQty || p.name !== l.name || p.trackStock !== l.trackStock) {
        next[l.id] = { ...l, name: p.name, price: p.price, trackStock: p.trackStock, stockQty: p.stockQty };
        changed = true;
      }
    }
    if (changed) commit(next);
  }, []);

  const lines = Object.values(snapshot).filter((l) => l.qty > 0);
  return {
    /** id товара → количество (для плиток) */
    qty: Object.fromEntries(lines.map((l) => [l.id, l.qty])) as Record<number, number>,
    lines,
    count: lines.reduce((s, l) => s + l.qty, 0),
    total: lines.reduce((s, l) => s + l.price * l.qty, 0),
    add,
    clear,
    sync,
  };
}
