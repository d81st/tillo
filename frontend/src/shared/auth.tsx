import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, apiEvents, getToken, refreshToken, setToken } from './api';
import type { Permission, User } from './types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  loginTelegram: (initData: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (perm: Permission) => boolean;
  canAny: (...perms: Permission[]) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

declare global {
  interface Window {
    Telegram?: { WebApp?: { initData?: string; ready?: () => void; expand?: () => void } };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // Токен есть — проверяем; нет — пробуем refresh-cookie, затем Telegram Web App
        if (getToken() || (await refreshToken())) {
          const me = await api<User>('/api/auth/me');
          if (alive) setUser(me);
          return;
        }
        const initData = window.Telegram?.WebApp?.initData;
        if (initData) {
          const data = await api<{ token: string; user: User }>('/api/auth/telegram', { method: 'POST', body: { initData } });
          setToken(data.token);
          if (alive) setUser(data.user);
        }
      } catch {
        setToken(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    window.Telegram?.WebApp?.ready?.();
    window.Telegram?.WebApp?.expand?.();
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

  const loginTelegram = useCallback(async (initData: string) => {
    const data = await api<{ token: string; user: User }>('/api/auth/telegram', { method: 'POST', body: { initData } });
    setToken(data.token);
    setUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    // Кэш данных офлайн-режима не должен пережить выход из аккаунта
    if ('caches' in window) caches.delete('gameclub-api').catch(() => {});
    setToken(null);
    setUser(null);
  }, []);

  const can = useCallback((perm: Permission) => !!user?.permissions.includes(perm), [user]);
  const canAny = useCallback((...perms: Permission[]) => perms.some((p) => !!user?.permissions.includes(p)), [user]);

  return (
    <AuthContext.Provider value={{ user, loading, login, loginTelegram, logout, can, canAny }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
