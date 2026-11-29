import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../../middleware/errors.js';
import { MODULE_LABELS, MODULE_REQUIRES, MODULES, PERM_MODULE, needsOwnBusiness, type ModuleKey } from '../../catalog/directions.js';

export { MODULE_LABELS, MODULE_REQUIRES, MODULES, PERM_MODULE, type ModuleKey };

/**
 * Модули клуба по выбору владельца. Список, подписи и связи — в catalog/directions.ts.
 * Выключенный модуль не выполняется сервером (403 MODULE_OFF) — даже если запрос отправить в обход интерфейса.
 */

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

/**
 * Целую отрасль (салон в клубе, гостиницу в магазине) внутри бизнеса не включаем — это отдельное заведение
 * со своей кассой: отдельный бизнес в «Все мои бизнесы». Уже включённое раньше остаётся (проверяем только новое).
 */
export function assertDirectionsFit(industry: string, next: readonly ModuleKey[], old: readonly ModuleKey[] = []): void {
  const extra = next.filter((m) => !old.includes(m) && needsOwnBusiness(industry, m));
  if (extra.length) {
    throw new HttpError(
      400,
      `${extra.map((m) => `«${MODULE_LABELS[m]}»`).join(', ')} — отдельное заведение со своей кассой: создайте для него отдельный бизнес в «Все мои бизнесы»`,
      'OWN_BUSINESS',
      'modules',
    );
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
