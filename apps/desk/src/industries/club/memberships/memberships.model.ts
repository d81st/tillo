/** «8 ч 30 мин», «45 мин», «10 ч» */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} мин`;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

/**
 * Сколько списать с абонемента при закрытии сессии — та же формула, что на сервере:
 * минуты — сколько сыграно, но не больше остатка; сумма — доля стоимости времени, не больше остатка к оплате.
 */
export function coverage(a: { minutesPlayed: number; minutesLeft: number; timeAmount: number; maxAmount: number }) {
  const minutes = Math.min(a.minutesPlayed, a.minutesLeft);
  const raw = a.minutesPlayed > 0 ? Math.round((a.timeAmount * minutes) / a.minutesPlayed) : 0;
  return { minutes, amount: Math.max(0, Math.min(raw, a.maxAmount)) };
}
