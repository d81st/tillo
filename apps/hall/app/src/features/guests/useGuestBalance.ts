import { createEffect, createSignal, onCleanup, type Accessor } from 'solid-js';
import { get } from '../../shared/api';
import type { GuestCard } from '../../shared/types';

/** Сколько сейчас на балансе гостя; 0 — у разового гостя и пока ответ не пришёл */
export function useGuestBalance(guestId: Accessor<number | null | undefined>): Accessor<number> {
  const [balance, setBalance] = createSignal(0);
  createEffect(() => {
    const id = guestId();
    if (!id) return setBalance(0);
    let live = true;
    get<GuestCard>(`/guests/${id}`)
      .then((c) => live && setBalance(c.guest.balance))
      .catch(() => {});
    onCleanup(() => (live = false));
  });
  return balance;
}
