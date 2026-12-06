import type { AxiosRequestConfig } from 'axios';
import { useAuthStore } from '@/features/auth/model/useAuthStore';
import apiClient from '@/shared/api/client';
import type { LoginResponse } from '../types';
import type { AuthUser, SessionsInfo } from '../types/auth';

export const authService = {
  /**
   * Выполняет вход в систему.
   *
   * Под backend возвращает в теле ответа только профиль
   * (`{ id, full_name, role }`) — access/refresh/csrf токены приходят
   * исключительно в HttpOnly cookies, которые axios автоматически
   * прикрепляет ко всем последующим запросам благодаря `withCredentials: true`.
   *
   * @param config — опциональный axios config. Поддерживает `silent: true`
   * для подавления автоматического error-toast в interceptor'е и
   * `background: true`, если потребуется в будущем.
   */
  async login(
    login: string,
    password: string,
    config?: AxiosRequestConfig,
  ): Promise<LoginResponse> {
    const response = await apiClient.post<LoginResponse>('/login', { login, password }, config);

    return response.data;
  },

  async getCurrentUser(): Promise<AuthUser> {
    const response = await apiClient.get<AuthUser>('/me');
    return response.data;
  },

  /**
   * Серверный logout (A2).
   *
   * Шлёт `POST /api/session/logout` (сервер закрывает сеанс этого устройства) через `apiClient` с `background: true`, чтобы
   * запрос не подсвечивался Global_Loading_Manager'ом. Серверная ошибка
   * (сеть/4xx/5xx) проглатывается требует, чтобы
   * локальный `Auth_Store.logout` отработал независимо от исхода
   * серверного вызова. `useAuthStore.getState.logout` вызывается
   * ровно один раз в `finally`.
   */
  async logout(): Promise<void> {
    try {
      await apiClient.post('/session/logout', undefined, { background: true });
    } catch {
      // Серверная ошибка не должна блокировать локальный logout.
    } finally {
      useAuthStore.getState().logout();
    }
  },

  /**
   * Тонкий wrapper над `POST /api/session/refresh` (A3).
   *
   * Используется `Refresh_Coordinator`-ом внутри `API_Client` для
   * single-flight продления сессии. Стор не трогается — backend
   * перевыпускает все три auth-cookie, профиль уже в `Auth_Store`.
   * `silent: true` глушит автоматический error-toast: фейл
   * refresh уходит в terminal sink (`forceLogout`), отдельный toast
   * пользователю не нужен. `background: true` — refresh не
   * показывается как видимый сетевой round-trip.
   */
  async refreshSession(): Promise<void> {
    await apiClient.post('/session/refresh', undefined, { background: true, silent: true });
  },

  /** Смена своего пароля; остальные устройства выходят. */
  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<{ sessions_revoked: number }> {
    const response = await apiClient.post<{ sessions_revoked: number }>(
      '/password',
      { current_password: currentPassword, new_password: newPassword },
      { silent: true },
    );
    return response.data;
  },

  /** Устройства, где выполнен вход, и можно ли завершать другие сеансы. */
  async getSessions(): Promise<SessionsInfo> {
    const response = await apiClient.get<SessionsInfo>('/sessions', { background: true });
    return response.data;
  },

  /** Завершить сеанс другого устройства. */
  async revokeSession(id: string): Promise<void> {
    await apiClient.delete(`/sessions/${id}`);
  },

  /** «Выйти на всех других устройствах». */
  async revokeOtherSessions(): Promise<number> {
    const response = await apiClient.post<{ revoked: number }>('/sessions/revoke-others');
    return response.data.revoked;
  },
};
