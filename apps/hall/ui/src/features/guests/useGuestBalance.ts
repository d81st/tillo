import { useEffect, useState } from 'react';
import { get } from '../../shared/api';
import type { GuestCard } from '../../shared/types';

/** Сколько сейчас на балансе гостя; 0 — у разового гостя и пока ответ не пришёл */
export function useGuestBalance(guestId: number | null | undefined): number {
  const [balance, setBalance] = useState(0);
  useEffect(() => {
    if (!guestId) return setBalance(0);
    let live = true;
    get<GuestCard>(`/guests/${guestId}`)
      .then((c) => live && setBalance(c.guest.balance))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [guestId]);
  return balance;
}
