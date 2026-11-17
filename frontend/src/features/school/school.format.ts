/** Подписи раздела: дни недели, месяцы, отметки */

export const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

/** «2026-11» → «ноябрь 2026» */
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Сдвиг месяца «2026-11» на ±n */
export function shiftMonth(m: string, n: number): string {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** «Пн, Ср, Пт · 18:00, 90 мин» */
export const scheduleText = (days: number[], startsAt: string, durationMin: number) => `${days.map((d) => DAYS[d]).join(', ')} · ${startsAt}, ${durationMin} мин`;

/** «пн, 16 ноября» из ГГГГ-ММ-ДД без сдвига пояса */
export const dayTitle = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });

/** День недели даты: 0 — понедельник */
export const weekdayOf = (ymd: string) => (new Date(`${ymd}T12:00:00`).getDay() + 6) % 7;

export const MARKS = {
  present: { label: 'Пришёл', short: '✓', tone: 'success' },
  late: { label: 'Опоздал', short: 'оп', tone: 'warning' },
  absent: { label: 'Нет', short: '✕', tone: 'danger' },
  excused: { label: 'Уваж.', short: 'ув', tone: 'neutral' },
} as const;
