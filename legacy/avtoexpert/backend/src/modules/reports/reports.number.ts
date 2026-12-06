/**
 * Номер заключения «ДД-N/ММ/07»: день и месяц из даты заключения, N —
 * порядковый номер за день, общий для офиса («30-4/09/07» — четвёртое
 * заключение 30 сентября).
 */
export const REPORT_NUMBER_RE = /^(\d{1,2})-(\d{1,4})\/(\d{2})\/(\d{2})$/;

/** Порядковые номера, занятые на дату 'YYYY-MM-DD', по возрастанию. */
export function takenSeqNumbers(numbers: string[], isoDate: string): number[] {
  const [, month, day] = isoDate.split('-').map(Number);
  return numbers
    .map((n) => n.trim().match(REPORT_NUMBER_RE))
    .filter((m) => m !== null)
    .filter((m) => Number(m[1]) === day && Number(m[3]) === month)
    .map((m) => Number(m[2]))
    .sort((a, b) => a - b);
}
