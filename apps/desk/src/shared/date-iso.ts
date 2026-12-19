/** Дата «ГГГГ-ММ-ДД» для полей выбора даты — общее для экранов на React и на Solid */

/** «2026-10-17» ↔ локальная дата без сдвига часового пояса */
export const fromISO = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const toISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export const WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** «11 окт 2026» — поле даты; день недели показывается отдельно (в узком поле прячется) */
export const dateLabel = (iso: string) => {
  const d = fromISO(iso);
  return { date: `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`, weekday: WEEKDAYS_SHORT[d.getDay()] };
};
