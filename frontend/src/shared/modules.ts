import type { ModuleKey, Permission } from './types';

/**
 * Связи модулей — копия таблицы сервера (backend/src/lib/modules.ts). Сервер проверяет те же правила,
 * так что неправильный набор не сохранится даже в обход интерфейса.
 */
export const MODULE_LABELS: Record<ModuleKey, string> = {
  stations: 'Точки',
  bar: 'Бар и склад',
  shifts: 'Смены и касса',
  expenses: 'Расходы',
  bookings: 'Бронирование',
  debts: 'Долги',
  telegram: 'Telegram-бот для клиентов',
  salon: 'Салон: услуги, мастера, запись',
  cafe: 'Кафе: столы, заказы, кухня',
  shop: 'Интернет-магазин: заказы из каталога',
  delivery: 'Доставка заказов магазина',
  hotel: 'Гостиница: номера и ночи',
};

/** Что модулю нужно, чтобы работать */
export const MODULE_REQUIRES: Partial<Record<ModuleKey, ModuleKey[]>> = {
  bookings: ['stations'],
  telegram: ['debts'],
  cafe: ['bar'],
  shop: ['bar'],
  delivery: ['shop'],
};

/** Права, которые действуют только при включённом модуле */
export const PERM_MODULE: Partial<Record<Permission, ModuleKey>> = {
  'debts.manage': 'debts',
  'debts.approve': 'debts',
  'bar.sell': 'bar',
  'bookings.manage': 'bookings',
  'expenses.manage': 'expenses',
  'visits.manage': 'salon',
  'visits.own': 'salon',
  'visits.pay': 'salon',
  'services.manage': 'salon',
  'orders.manage': 'cafe',
  'orders.pay': 'cafe',
  'kitchen.view': 'cafe',
  'tables.manage': 'cafe',
  'sales.refund': 'bar',
  'shop.manage': 'shop',
  'shop.pay': 'shop',
  'delivery.manage': 'delivery',
  'hotel.manage': 'hotel',
  'hotel.pay': 'hotel',
};

/** Включить модуль — и всё, что ему нужно (по цепочке) */
export function withRequirements(mods: ModuleKey[], m: ModuleKey): ModuleKey[] {
  const out = new Set([...mods, m]);
  const stack = [m];
  while (stack.length) {
    for (const r of MODULE_REQUIRES[stack.pop()!] ?? []) {
      if (!out.has(r)) {
        out.add(r);
        stack.push(r);
      }
    }
  }
  return [...out];
}

/** Какие включённые модули перестанут работать, если выключить m (по цепочке) */
export function dependentsOf(mods: ModuleKey[], m: ModuleKey): ModuleKey[] {
  const off = new Set<ModuleKey>([m]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const x of mods) {
      if (!off.has(x) && (MODULE_REQUIRES[x] ?? []).some((r) => off.has(r))) {
        off.add(x);
        changed = true;
      }
    }
  }
  off.delete(m);
  return mods.filter((x) => off.has(x));
}
