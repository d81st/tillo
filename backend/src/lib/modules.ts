import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../middleware/errors.js';

/**
 * Модули клуба по выбору владельца. Клиенты, сотрудники, настройки, аудит и отчёты есть всегда.
 * Выключенный модуль не выполняется сервером (403 MODULE_OFF) — даже если запрос отправить в обход интерфейса.
 */
export const MODULES = ['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram', 'salon', 'cafe', 'shop', 'delivery', 'hotel'] as const;
export type ModuleKey = (typeof MODULES)[number];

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

/**
 * Что модулю нужно, чтобы работать: без этого он не имеет смысла.
 * Одна таблица для сервера и интерфейса (копия — во фронтенде, shared/modules.ts).
 */
export const MODULE_REQUIRES: Partial<Record<ModuleKey, ModuleKey[]>> = {
  // Бронируют точки
  bookings: ['stations'],
  // Бот показывает клиенту его долги и шлёт напоминания о них
  telegram: ['debts'],
  // Заказы кафе — блюда из меню (товары)
  cafe: ['bar'],
  // Заказы магазина — из общего каталога
  shop: ['bar'],
  // Курьер ведёт заказы магазина, а не свою копию
  delivery: ['shop'],
};

/**
 * Права, которые действуют только при включённом модуле. Выключили модуль — право «спит»:
 * сотрудник его сохраняет, но ни сервер, ни интерфейс его не применяют (например, «В долг» пропадает из оплаты).
 */
export const PERM_MODULE: Record<string, ModuleKey> = {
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

/** Набор модулей без «висящих» зависимостей; иначе — понятная ошибка, чего не хватает */
export function assertModuleDeps(next: readonly ModuleKey[]): void {
  for (const m of next) {
    const missing = (MODULE_REQUIRES[m] ?? []).filter((r) => !next.includes(r));
    if (missing.length) {
      throw new HttpError(
        400,
        `«${MODULE_LABELS[m]}» работает только вместе с ${missing.length > 1 ? 'модулями' : 'модулем'} ${missing.map((r) => `«${MODULE_LABELS[r]}»`).join(', ')}`,
        'VALIDATION',
        'modules',
      );
    }
  }
}

export function requireModule(m: ModuleKey) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (req.user && !req.user.modules.includes(m)) {
      next(new HttpError(403, `Модуль «${MODULE_LABELS[m]}» выключен в настройках клуба`, 'MODULE_OFF'));
      return;
    }
    next();
  };
}
