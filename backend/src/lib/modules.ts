import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../middleware/errors.js';

/**
 * Модули клуба по выбору владельца. Клиенты и долги, сотрудники, настройки, аудит и отчёты есть всегда.
 * Выключенный модуль не выполняется сервером (403 MODULE_OFF) — даже если запрос отправить в обход интерфейса.
 */
export const MODULES = ['stations', 'bar', 'shifts', 'expenses', 'bookings'] as const;
export type ModuleKey = (typeof MODULES)[number];

export const MODULE_LABELS: Record<ModuleKey, string> = {
  stations: 'Точки',
  bar: 'Бар и склад',
  shifts: 'Смены и касса',
  expenses: 'Расходы',
  bookings: 'Бронирование',
};

export function requireModule(m: ModuleKey) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (req.user && !req.user.modules.includes(m)) {
      next(new HttpError(403, `Модуль «${MODULE_LABELS[m]}» выключен в настройках клуба`, 'MODULE_OFF'));
      return;
    }
    next();
  };
}
