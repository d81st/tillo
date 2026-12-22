/** Рабочий день клуба: от открытия до закрытия (закрытие после полуночи — уже завтра). Без фреймворка */
export function businessDayWindow(openTime: string, closeTime: string, now: number): { from: number; to: number } {
  const at = (base: Date, hm: string) => {
    const [h, m] = hm.split(':').map(Number);
    const d = new Date(base);
    d.setHours(h || 0, m || 0, 0, 0);
    return d.getTime();
  };
  const today = new Date(now);
  let from = at(today, openTime || '10:00');
  let to = at(today, closeTime || '02:00');
  if (to <= from) to += 86400000;
  // Ночь после полуночи до закрытия — это ещё вчерашний день клуба
  if (now < from && now < to - 86400000) {
    from -= 86400000;
    to -= 86400000;
  }
  return { from, to };
}

/** Доля вчерашней выручки, с которой сравнение имеет смысл: утром «+6000 %» к двум чекам ничего не говорит */
const MIN_SHARE = 0.1;

/**
 * «К вчера на это время», в процентах. Отчёт за день — с полуночи до полуночи, поэтому и вчера берём с полуночи до
 * этой же минуты: ночные часы клуба есть с обеих сторон. null — вчера к этому времени почти ничего не было
 */
export function sameTimeDelta(today: Array<{ hour: number; revenue: number }>, yesterday: Array<{ hour: number; revenue: number }>, hour: number, minute: number): number | null {
  const total = yesterday.reduce((s, h) => s + h.revenue, 0);
  const soFar = yesterday.reduce((s, h) => s + (h.hour < hour ? h.revenue : h.hour === hour ? (h.revenue * minute) / 60 : 0), 0);
  if (soFar <= 0 || soFar < total * MIN_SHARE) return null;
  return Math.round((today.reduce((s, h) => s + h.revenue, 0) / soFar - 1) * 100);
}
