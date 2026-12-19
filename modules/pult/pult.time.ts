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
