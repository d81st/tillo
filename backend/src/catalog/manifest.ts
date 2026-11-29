/**
 * Описание модуля Tillo (манифест) — чистые данные, без кода сервера: его читают и сервер, и интерфейс.
 * Модуль кладёт описание в свою папку (`core/<модуль>/` или `industries/…/<модуль>/`, файл `<модуль>.manifest.ts`), каталог направлений
 * (`directions.ts`) собирает их в реестр — одной строкой на модуль. Ядро берёт отсюда всё отраслевое:
 * ключ и связи модуля, его права и у каких ролей они есть по умолчанию.
 */

/** Роли сотрудников бизнеса (администратор системы прав бизнеса не получает) */
export type StaffRole = 'owner' | 'admin' | 'operator' | 'master' | 'waiter' | 'cook';

export interface PermissionSpec {
  readonly key: string;
  /** У каких ролей право есть по умолчанию (дальше владелец бизнеса выдаёт и забирает точечно) */
  readonly roles: readonly StaffRole[];
  /**
   * Действует, только пока модуль включён (выключили «Долги» — «В долг» недоступен везде). По умолчанию да.
   * false — право модуля, но выключение модуля его не гасит (так было до перехода на модули — не меняем)
   */
  readonly gated?: boolean;
}

export interface ModuleManifest {
  readonly key: string;
  /** direction — целая отрасль (своя касса, отдельное заведение); tool — инструмент, включается в любом бизнесе */
  readonly kind: 'direction' | 'tool';
  readonly label: string;
  readonly description: string;
  readonly icon: string;
  /** Без каких модулей не работает */
  readonly requires: readonly string[];
  readonly permissions: readonly PermissionSpec[];
}

/** Описать модуль: проверка формы и точные типы ключей и прав (из них собираются типы ModuleKey и Permission) */
export function defineModule<const M extends ModuleManifest>(m: M): M {
  return m;
}

/** Права ядра — нужны любому бизнесу, от модулей не зависят */
export function definePermissions<const P extends readonly PermissionSpec[]>(p: P): P {
  return p;
}
