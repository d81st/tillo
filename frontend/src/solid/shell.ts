import { createContext, useContext, type Accessor } from 'solid-js';
import type { ConfirmFn } from '../shared/ui/confirm';
import type { ToastApi } from '../shared/ui/feedback';
import type { ModuleKey, Permission, Summary, User } from '../shared/types';
import type { PartLoader } from '../shared/screens';

/**
 * Что оболочка сайта даёт странице на Solid: вход и права, переходы, уведомления, подтверждения, обновление раздела.
 * Пока оболочка на React, всё это приходит из неё через solid/island.tsx; когда оболочка перейдёт на Solid,
 * эти же функции будут браться из неё напрямую — страницам ничего менять не придётся.
 */
export interface ShellAuth {
  user: User | null;
  can: (perm: Permission) => boolean;
  canAny: (...perms: Permission[]) => boolean;
  hasModule: (m: ModuleKey) => boolean;
}

export interface ShellLocation {
  pathname: string;
  search: string;
  hash: string;
  state: unknown;
}

export interface Shell {
  auth: Accessor<ShellAuth>;
  location: Accessor<ShellLocation>;
  /** Сводка бизнеса (шапка, значки меню: долги к звонку, неутверждённые погашения); без входа — null */
  summary: Accessor<Summary | null>;
  navigate: (to: string, opts?: { replace?: boolean; state?: unknown }) => void;
  toast: ToastApi;
  confirm: ConfirmFn;
  /** Сводка бизнеса (шапка, значки меню) — обновить после своих действий */
  refreshSummary: () => Promise<void>;
  /** Функция обновления раздела (жест «потянуть вниз»); null — снять */
  setPageRefresh: (fn: (() => Promise<unknown> | void) | null) => void;
  /** Перейти в другой свой бизнес (новый вход оболочки) и открыть адрес */
  switchBusiness: (businessId: number, to?: string) => Promise<void>;
  /** Войти по выданному серверу входу (новый бизнес) и открыть адрес */
  enterBusiness: (token: string, to?: string) => Promise<void>;
  /** Выйти из аккаунта (на сервере и в оболочке) */
  logout: () => Promise<void>;
  /** Перечитать вход: права и модули после их изменения */
  reloadUser: () => Promise<void>;
  /**
   * Показать часть на React внутри страницы на Solid — в узле host (пока раздел модуля ещё не переведён: точки,
   * план зала и тарифы в настройках, окно запуска сессии в «Бронях»). Часть живёт в дереве оболочки (порталом), поэтому
   * видит вход, переходы, уведомления и подтверждения, как обычная страница. update — новые свойства, remove — убрать.
   */
  reactPart: <P extends object>(host: HTMLElement, load: PartLoader<P>, props: P) => { update: (props: P) => void; remove: () => void };
}

export const ShellContext = createContext<Shell>();

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error('Страница на Solid открыта не через оболочку сайта (solid/island.tsx)');
  return shell;
}
