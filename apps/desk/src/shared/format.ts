import type { ExpenseCategory, MethodLabel, Role, TrustStatus } from './types';

const nf = new Intl.NumberFormat('ru-RU');

/** 150 000 сум (минус — со знаком «−») */
export function formatUZS(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  const s = nf.format(Math.abs(Math.round(amount)));
  return `${amount < 0 ? '−' : ''}${s} сум`;
}

/** Со знаком: +150 000 / −20 000 */
export function formatNumber(n: number): string {
  return nf.format(n);
}

/** Минуты → «1 ч 20 мин» / «45 мин» */
/**
 * Минуты → «45 мин», «3 ч 20 мин», «2 д 4 ч», «1 нед 3 д».
 * Показываем две старшие единицы: для долгих сессий минуты уже не важны.
 */
export function formatDuration(totalMinutes: number | null | undefined): string {
  if (!totalMinutes || totalMinutes < 0) return '0 мин';
  const m = Math.floor(totalMinutes);
  const weeks = Math.floor(m / 10080);
  const days = Math.floor((m % 10080) / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  const parts: Array<[number, string]> = [
    [weeks, 'нед'],
    [days, 'д'],
    [hours, 'ч'],
    [mins, 'мин'],
  ];
  const first = parts.findIndex(([v]) => v > 0);
  return parts
    .slice(first, first + 2)
    .filter(([v]) => v > 0)
    .map(([v, u]) => `${v} ${u}`)
    .join(' ');
}

/** Секунды → ЧЧ:ММ:СС; от суток — «2 д 03:15:20» */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const days = Math.floor(s / 86400);
  const hh = String(Math.floor((s % 86400) / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${days > 0 ? `${days} д ` : ''}${hh}:${mm}:${ss}`;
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
  const h = Math.round(m / 60);
  if (h < 48) return `${h} ч назад`;
  // «171 ч назад» не читается — после двух суток считаем днями
  const d = Math.round(h / 24);
  return `${d} ${plural(d, 'день', 'дня', 'дней')} назад`;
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
    // Неразрывные пробелы: номер не переносится на середине
    return `+998\u00a0${d.slice(3, 5)}\u00a0${d.slice(5, 8)}\u00a0${d.slice(8, 10)}\u00a0${d.slice(10, 12)}`;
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

const METHOD_LABELS: Record<string, string> = {
  cash: 'Наличные',
  card: 'Карта',
  online: 'Онлайн',
  transfer: 'Перевод',
  debt: 'В долг',
  mixed: 'Смешанная',
  membership: 'Абонемент',
  certificate: 'Сертификат',
  balance: 'С баланса гостя',
};

export function methodLabel(m: MethodLabel | string | null | undefined): string {
  return m ? (METHOD_LABELS[m] ?? m) : '—';
}

/** Подпись зоны точки; у точки без зоны — «Без зоны» */
export function zoneLabel(zone: string | null | undefined): string {
  return zone?.trim() || 'Без зоны';
}

export const TRUST_LABELS: Record<TrustStatus, string> = {
  reliable: 'Надёжный',
  normal: 'Обычный',
  watch: 'Под наблюдением',
  stop: 'Стоп-лист',
};

export const TRUST_TONES: Record<TrustStatus, 'success' | 'neutral' | 'warning' | 'danger'> = {
  reliable: 'success',
  normal: 'neutral',
  watch: 'warning',
  stop: 'danger',
};

export const ROLE_LABELS: Record<Role, string> = {
  superadmin: 'Администратор системы',
  owner: 'Владелец',
  admin: 'Администратор',
  operator: 'Кассир',
  master: 'Мастер',
  waiter: 'Официант',
  cook: 'Повар',
};

/** Роль словами с учётом отрасли: в учебном центре «мастер» — это учитель */
export function roleLabel(role: Role, industry?: string | null): string {
  if (role === 'master' && industry === 'school') return 'Учитель';
  return ROLE_LABELS[role];
}

export const EXPENSE_LABELS: Record<ExpenseCategory, string> = {
  purchase: 'Закупка',
  salary: 'Зарплата',
  prize: 'Призы',
  rent: 'Аренда',
  utilities: 'Коммунальные',
  other: 'Прочее',
};

export const UNIT_LABELS: Record<string, string> = { pcs: 'шт', l: 'л', kg: 'кг', portion: 'порц.' };

/** Килограммы из граммов: 1250 → «1,25» */
export function kgText(grams: number): string {
  return (grams / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 });
}

/**
 * Количество товара для экрана. Товар на вес хранится в граммах — показываем килограммы:
 * qty(450, { byWeight: true }) → «0,45 кг»; qty(3, { unit: 'pcs' }) → «3 шт».
 */
export function formatQty(qty: number, p: { byWeight?: boolean; unit?: string } | undefined, opts: { unit?: boolean } = {}): string {
  if (p?.byWeight) return `${kgText(qty)} кг`;
  return opts.unit === false ? String(qty) : `${qty} ${UNIT_LABELS[p?.unit ?? 'pcs'] ?? 'шт'}`;
}

/** Строка позиции чека: «Кола × 2» или «Яблоки 0,45 кг» (qtyUnit 1000 — граммы) */
export function itemQtyLabel(name: string, qty: number, qtyUnit?: number): string {
  return qtyUnit === 1000 ? `${name} ${kgText(qty)} кг` : `${name} × ${qty}`;
}

/** Разбор веса из поля: «1,25» или «1.25» кг → 1250 г; пусто или ошибка — null */
export function parseKg(s: string): number | null {
  const t = s.replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const v = Number(t);
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v * 1000);
}

/** Сумма строки: штуки × цена или граммы × цена за кг / 1000 — как на сервере */
export function lineAmount(price: number, qty: number, byWeight?: boolean): number {
  return byWeight ? Math.round((price * qty) / 1000) : price * qty;
}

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
