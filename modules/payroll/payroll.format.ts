import type { EntryKind, PayrollRow } from './payroll.types.js';

/** Подписи и расчёты раздела без разметки и без зависимостей — страница, окна и карточка «Моя зарплата» */

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

/** «2026-11» → «Ноябрь 2026» */
export function monthTitle(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Соседний месяц: shiftMonth('2026-01', -1) → '2025-12' */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const ENTRY_LABEL: Record<EntryKind, string> = { bonus: 'Премия', penalty: 'Штраф', advance: 'Аванс', payout: 'Выплата' };

/** У кого оплата не задана и за месяц ничего нет — не строка прочерков, а одна строка внизу */
export const isIdle = (x: PayrollRow) => !x.monthly && !x.perShift && !x.accrued && !x.advance && !x.payout && !x.commission && x.entries.length === 0;
