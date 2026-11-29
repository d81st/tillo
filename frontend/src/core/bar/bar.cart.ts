import { useCallback, useSyncExternalStore } from 'react';
import { useAuth } from '../../shared/auth';
import type { Product } from '../catalog';
import { lineAmount } from '../../shared/format';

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
  /** На вес: qty — граммы, price — за кг */
  byWeight?: boolean;
}
type Items = Record<number, CartItem>;

const MAX_QTY = 99;
/** На вес — до 100 кг за раз (граммы) */
const MAX_GRAMS = 100_000;
const maxOf = (p: { byWeight?: boolean }) => (p.byWeight ? MAX_GRAMS : MAX_QTY);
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
export function canAdd(p: Pick<Product, 'trackStock' | 'stockQty' | 'byWeight'>, inCart: number) {
  return inCart < maxOf(p) && (!p.trackStock || p.stockQty - inCart > 0);
}

export function useBarCart() {
  const { user } = useAuth();
  load(String(user?.id ?? 'anon'));
  const snapshot = useSyncExternalStore(subscribe, () => items);

  /** +1 / −1 (или любое delta); цена и остаток обновляются из свежих данных товара */
  const add = useCallback((p: Product | CartItem, delta = 1) => {
    const cur = items[p.id];
    const qty = Math.min(maxOf(p), (cur?.qty ?? 0) + delta);
    const next = { ...items };
    if (qty <= 0) delete next[p.id];
    else next[p.id] = { id: p.id, name: p.name, price: p.price, trackStock: p.trackStock, stockQty: p.stockQty, byWeight: !!p.byWeight, qty };
    commit(next);
  }, []);
  /** Задать количество целиком (вес в граммах); 0 — убрать из корзины */
  const set = useCallback((p: Product | CartItem, qty: number) => {
    const cur = items[p.id];
    add(p, qty - (cur?.qty ?? 0));
  }, [add]);
  const clear = useCallback(() => commit({}), []);
  /** Свежие цены и остатки из списка товаров: корзина могла пролежать какое-то время */
  const sync = useCallback((products: Product[]) => {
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
  }, []);

  const lines = Object.values(snapshot).filter((l) => l.qty > 0);
  return {
    /** id товара → количество (для плиток) */
    qty: Object.fromEntries(lines.map((l) => [l.id, l.qty])) as Record<number, number>,
    lines,
    // Весовая позиция — одна штука в счётчике
    count: lines.reduce((s, l) => s + (l.byWeight ? 1 : l.qty), 0),
    total: lines.reduce((s, l) => s + lineAmount(l.price, l.qty, l.byWeight), 0),
    add,
    set,
    clear,
    sync,
  };
}
