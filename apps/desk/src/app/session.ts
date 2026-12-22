import { createSignal } from 'solid-js';
import { PERM_MODULE } from '../shared/modules';
import { apiEvents, getToken, refreshToken, setToken } from '../shared/api';
import { rpc } from '../shared/rpc';
import type { ModuleKey, Permission, User } from '../shared/types';

/**
 * Вход в приложение (бывший AuthProvider на React): кто вошёл, его права и модули, вход и выход, переход в другой
 * бизнес. Одно состояние на вкладку — страницы получают его через оболочку (solid/shell.ts → useAuth).
 */
const [user, setUser] = createSignal<User | null>(null);
const [loading, setLoading] = createSignal(true);

/** Право действует, если выдано и его модуль включён — как на сервере (выключили «Долги» — «В долг» пропал везде) */
function can(perm: Permission): boolean {
  const u = user();
  if (!u?.permissions.includes(perm)) return false;
  const m = PERM_MODULE[perm];
  return !m || u.modules.includes(m);
}

/** Вход по паролю. Включён вход с кодом из Telegram — сервер вернул билет второго шага (глава 33) */
async function login(username: string, password: string): Promise<{ ticket: string; bot: string | null } | null> {
  const data = await rpc.auth.login({ username, password });
  if ('twoStep' in data) return { ticket: data.ticket, bot: data.bot };
  setToken(data.token);
  setUser(data.user);
  return null;
}

/** Второй шаг: код из Telegram */
async function loginCode(ticket: string, code: string): Promise<void> {
  const data = await rpc.auth.loginCode({ ticket, code });
  setToken(data.token);
  setUser(data.user);
}

async function reloadUser(): Promise<void> {
  setUser(await rpc.auth.me());
}

/** Новые токены уже получены (например, при создании бизнеса) — открыть приложение заново */
async function enterBusiness(token: string, to = '/'): Promise<void> {
  setToken(token);
  // Данные прежнего бизнеса не должны мелькнуть в новом: сбрасываем офлайн-кэш и открываем приложение заново
  if ('caches' in window) await caches.delete('tillo-api').catch(() => false);
  window.location.assign(to);
}

/** Перейти в другой бизнес этого входа: новые токены и чистый экран */
async function switchBusiness(businessId: number, to?: string): Promise<void> {
  const data = await rpc.auth.switch({ businessId });
  await enterBusiness(data.token, to);
}

async function logout(): Promise<void> {
  await rpc.auth.logout().catch(() => {});
  // Кэш данных офлайн-режима не должен пережить выход из аккаунта
  if ('caches' in window) caches.delete('tillo-api').catch(() => {});
  setToken(null);
  setUser(null);
}

export const session = {
  user,
  loading,
  can,
  canAny: (...perms: Permission[]) => perms.some((p) => can(p)),
  hasModule: (m: ModuleKey) => !!user()?.modules.includes(m),
  login,
  loginCode,
  logout,
  reloadUser,
  enterBusiness,
  switchBusiness,
};

let started = false;

/** Поднять вход при открытии вкладки: токен есть — проверяем; нет — пробуем refresh-cookie */
export function startSession(): void {
  if (started) return;
  started = true;
  apiEvents.addEventListener('unauthorized', () => setUser(null));
  apiEvents.addEventListener('refreshed', (e) => setUser((e as CustomEvent<User>).detail));
  void (async () => {
    try {
      if (getToken() || (await refreshToken())) setUser(await rpc.auth.me());
    } catch {
      setToken(null);
    } finally {
      setLoading(false);
    }
  })();
}
