import type { Db } from '../lib/db.js';
import type { ModuleKey } from '../lib/modules.js';
import type { Permission } from '../lib/permissions.js';
import type { ResetPeriod } from '../lib/numbering.js';

/**
 * Ряд номеров («дела автоэкспертизы», «акты», «накладные»): ядро считает номера, а отрасль объявляет в `src/modules.ts`,
 * где лежат уже занятые, и умолчание. Настройки бизнеса (шаблон, сброс, строгий режим) хранятся в numbering_config.
 */
export interface NumberSeries {
  /** Ключ ряда: `[a-z][a-z0-9_]{1,31}` */
  key: string;
  label: string;
  /** Модуль, без которого ряда нет */
  module: ModuleKey;
  /** Права, с которыми можно спросить следующий номер */
  perms: Permission[];
  defaultPattern: string;
  defaultReset: ResetPeriod;
  /** Строгий режим по умолчанию: номер должен быть по шаблону и с датой документа */
  defaultStrict?: boolean;
  /** Занятые номера документов, чья дата попала в период (границы включительно, «ГГГГ-ММ-ДД»); `excludeId` — не считать этот документ (он сам правится) */
  taken(db: Db, from: string, to: string, excludeId?: number): Promise<string[]>;
}

export interface NumberingConfig {
  pattern: string;
  reset: ResetPeriod;
  /** Строгий режим: номер должен быть по шаблону и с датой документа */
  strict: boolean;
  /** Настройка изменена бизнесом (иначе — умолчание ряда) */
  custom: boolean;
}

export interface NumberingView extends NumberingConfig {
  series: string;
  label: string;
  defaultPattern: string;
  defaultReset: ResetPeriod;
  /** Пример: каким будет номер сегодня */
  example: string;
}
