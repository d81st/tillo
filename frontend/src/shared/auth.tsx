import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { PERM_MODULE } from './modules';
import { api, apiEvents, getToken, refreshToken, setToken } from './api';
import type { ModuleKey, Permission, User } from './types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Перечитать пользователя (например, после смены временного пароля) */
  reloadUser: () => Promise<void>;
  can: (perm: Permission) => boolean;
  /** Модуль клуба включён */
  hasModule: (m: ModuleKey) => boolean;
  canAny: (...perms: Permission[]) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // Токен есть — проверяем; нет — пробуем refresh-cookie
        if (getToken() || (await refreshToken())) {
          const me = await api<User>('/api/auth/me');
          if (alive) setUser(me);
        }
      } catch {
        setToken(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    const onUnauthorized = () => setUser(null);
    const onRefreshed = (e: Event) => setUser((e as CustomEvent<User>).detail);
    apiEvents.addEventListener('unauthorized', onUnauthorized);
    apiEvents.addEventListener('refreshed', onRefreshed);
    return () => {
      alive = false;
      apiEvents.removeEventListener('unauthorized', onUnauthorized);
      apiEvents.removeEventListener('refreshed', onRefreshed);
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const data = await api<{ token: string; user: User }>('/api/auth/login', { method: 'POST', body: { username, password } });
    setToken(data.token);
    setUser(data.user);
  }, []);

  const reloadUser = useCallback(async () => {
    setUser(await api<User>('/api/auth/me'));
  }, []);

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    // Кэш данных офлайн-режима не должен пережить выход из аккаунта
    if ('caches' in window) caches.delete('gameclub-api').catch(() => {});
    setToken(null);
    setUser(null);
  }, []);

  const hasModule = useCallback((m: ModuleKey) => !!user?.modules.includes(m), [user]);
  // Право действует, если выдано и его модуль включён — как на сервере (выключили «Долги» — «В долг» пропал везде)
  const can = useCallback(
    (perm: Permission) => {
      if (!user?.permissions.includes(perm)) return false;
      const m = PERM_MODULE[perm];
      return !m || user.modules.includes(m);
    },
    [user],
  );
  const canAny = useCallback((...perms: Permission[]) => perms.some((p) => can(p)), [can]);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, reloadUser, can, canAny, hasModule }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
