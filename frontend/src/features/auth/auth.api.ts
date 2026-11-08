import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: authApi.fn<Тип>(…) */

/** POST /api/auth/change-password */
export const changePassword = <T = unknown>(body: unknown) => api<T>('/api/auth/change-password', { method: 'POST', body });
