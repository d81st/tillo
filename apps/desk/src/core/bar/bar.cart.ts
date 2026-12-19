import { useSyncExternalStore } from 'react';
import { useAuth } from '../../shared/auth';
import { cartAdd, cartClear, cartSet, cartSnapshot, cartSync, cartView, subscribeCart, useCartOwner } from './bar.cart.store';
/** Общая корзина бара для React (счётчик в меню оболочки); сама корзина — bar.cart.store.ts */
export function useBarCart() {
  const { user } = useAuth();
  useCartOwner(String(user?.id ?? 'anon'));
  const snapshot = useSyncExternalStore(subscribeCart, cartSnapshot);
  return { ...cartView(snapshot), add: cartAdd, set: cartSet, clear: cartClear, sync: cartSync };
}
