import { createContext, useContext, type Accessor } from 'solid-js';
import type { ConfirmFn } from '../shared/ui/feedback.types';
import type { ToastApi } from '../shared/ui/feedback.types';
import type { ModuleKey, Permission, Summary, User } from '../shared/types';

/**
 * Что оболочка сайта даёт странице на Solid: вход и права, переходы, уведомления, подтверждения, обновление раздела.
 * Оболочку создаёт корень приложения (app/root.solid.tsx) поверх TanStack Router; страницы берут её через useShell().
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
  /** Подгрузить код раздела заранее (навели на ссылку) */
  preload?: (to: string) => void;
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
  /** Войти логином и паролем (страница входа). Вход с кодом из Telegram — билет второго шага, иначе null */
  login: (username: string, password: string, page?: string) => Promise<LoginCodeStep | null>;
  /** Второй шаг входа: 6 цифр из Telegram по билету */
  loginCode: (ticket: string, code: string) => Promise<void>;
  /** Выйти из аккаунта (на сервере и в оболочке) */
  logout: () => Promise<void>;
  /** Перечитать вход: права и модули после их изменения */
  reloadUser: () => Promise<void>;
}

/** Пароль верный, ждём код из Telegram (учебник, глава 33) */
export interface LoginCodeStep {
  ticket: string;
  bot: string | null;
}

export const ShellContext = createContext<Shell>();

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error('Страница на Solid открыта не через оболочку сайта (app/root.solid.tsx)');
  return shell;
}
