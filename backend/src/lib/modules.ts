import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../middleware/errors.js';
import { MODULE_LABELS, MODULE_REQUIRES, MODULES, PERM_MODULE, type ModuleKey } from '../catalog/directions.js';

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

export function requireModule(m: ModuleKey) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (req.user && !req.user.modules.includes(m)) {
      next(new HttpError(403, `Модуль «${MODULE_LABELS[m]}» выключен в настройках клуба`, 'MODULE_OFF'));
      return;
    }
    next();
  };
}
