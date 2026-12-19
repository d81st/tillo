import { createComputed, createMemo, createSignal, onCleanup } from 'solid-js';
import { useAuth } from '../../solid/shared/auth';
import { cartAdd, cartClear, cartSet, cartSnapshot, cartSync, cartView, subscribeCart, useCartOwner } from './bar.cart.store';

/**
 * Общая корзина бара для Solid: та же, что у React (bar.cart.store.ts). Количество на плитке, счётчик и сумма —
 * производные одного снимка: положили товар — меняются только они.
 */
export function createBarCart() {
  const { user } = useAuth();
  const [snap, setSnap] = createSignal(cartSnapshot(), { equals: false });
  createComputed(() => {
    useCartOwner(String(user()?.id ?? 'anon'));
    setSnap(cartSnapshot());
  });
  onCleanup(subscribeCart(() => setSnap(cartSnapshot())));
  const view = createMemo(() => cartView(snap()));
  return {
    qty: () => view().qty,
    lines: () => view().lines,
    count: () => view().count,
    total: () => view().total,
    add: cartAdd,
    set: cartSet,
    clear: cartClear,
    sync: cartSync,
  };
}
export type BarCart = ReturnType<typeof createBarCart>;
