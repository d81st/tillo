import type { ExpenseCategory, MethodLabel, Role, StationType } from './types';

const nf = new Intl.NumberFormat('ru-RU');

/** 150 000 сум (минус — со знаком «−») */
export function formatUZS(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  const s = nf.format(Math.abs(Math.round(amount)));
  return `${amount < 0 ? '−' : ''}${s} сум`;
}

/** Со знаком: +150 000 / −20 000 */
export function formatSigned(amount: number): string {
  if (amount === 0) return formatUZS(0);
  return `${amount > 0 ? '+' : '−'}${nf.format(Math.abs(Math.round(amount)))} сум`;
}

export function formatNumber(n: number): string {
  return nf.format(n);
}

/** Минуты → «1 ч 20 мин» / «45 мин» */
export function formatDuration(totalMinutes: number | null | undefined): string {
  if (!totalMinutes) return '0 мин';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m} мин`;
  if (m === 0) return `${h} ч`;
  return `${h} ч ${m} мин`;
}

/** Секунды → ЧЧ:ММ:СС */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** «12 сек назад», «3 мин назад» */
export function formatAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return 'только что';
  if (s < 60) return `${s} сек назад`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} мин назад`;
  return `${Math.round(m / 60)} ч назад`;
}

/** Возраст в днях: «сегодня», «3 дня» */
export function formatAgeDays(iso: string | null | undefined): string {
  if (!iso) return '';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return 'сегодня';
  return `${days} ${plural(days, 'день', 'дня', 'дней')}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** Дата клиента в формате YYYY-MM-DD */
export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayISO(): string {
  return isoDate(new Date());
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

/** Телефон для отображения: +998 90 123 45 67 */
export function formatPhone(p: string | null | undefined): string {
  const d = (p ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('998')) {
    return `+998 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8, 10)} ${d.slice(10, 12)}`;
  }
  return p ?? '';
}

/** Маска ввода телефона +998 XX XXX XX XX */
export function maskPhone(input: string): string {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('998')) d = d.slice(3);
  d = d.slice(0, 9);
  if (!d) return input.trim().startsWith('+') ? '+998 ' : '';
  const parts = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean);
  return `+998 ${parts.join(' ')}`;
}

export function phoneIsValid(masked: string): boolean {
  const d = masked.replace(/\D/g, '');
  return d.length === 0 || d.length === 12 || (d.length === 3 && d === '998');
}

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Наличные',
  card: 'Карта',
  transfer: 'Перевод',
  debt: 'В долг',
  mixed: 'Смешанная',
};

export function methodLabel(m: MethodLabel | string | null | undefined): string {
  return m ? (METHOD_LABELS[m] ?? m) : '—';
}

export const TYPE_LABELS: Record<StationType, string> = {
  ps: 'PlayStation',
  billiard: 'Бильярд',
  vr: 'VR',
  other: 'Другое',
};

export const TYPE_SHORT: Record<StationType, string> = { ps: 'PS', billiard: 'Бильярд', vr: 'VR', other: 'Другое' };

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Владелец',
  admin: 'Администратор',
  operator: 'Кассир',
};

export const EXPENSE_LABELS: Record<ExpenseCategory, string> = {
  purchase: 'Закупка',
  salary: 'Зарплата',
  rent: 'Аренда',
  utilities: 'Коммунальные',
  other: 'Прочее',
};

export const UNIT_LABELS: Record<string, string> = { pcs: 'шт', l: 'л', kg: 'кг', portion: 'порц.' };

const CATEGORY_LEGACY: Record<string, string> = { drink: 'Напитки', snack: 'Снеки', other: 'Прочее', '': 'Без категории' };
export function categoryLabel(c: string): string {
  return CATEGORY_LEGACY[c] ?? c;
}

/** Разбор суммы из поля ввода: «150 000» → 150000 */
export function parseMoney(s: string): number | null {
  const d = s.replace(/[^\d]/g, '');
  if (!d) return null;
  return Number(d);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}
