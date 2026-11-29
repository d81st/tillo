import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: staffApi.fn<Тип>(…) */

/** POST /api/users/{userId}/password */
export const resetPassword = <T = unknown>(userId: string | number, body: unknown) => api<T>(`/api/users/${userId}/password`, { method: 'POST', body });

/** GET /api/users */
export const listUsers = <T = unknown>() => api<T>('/api/users');

/** GET /api/users/attachable-admins */
export const listAttachableAdmins = <T = unknown>() => api<T>('/api/users/attachable-admins');

/** POST /api/users/{userId}/active */
export const setActive = <T = unknown>(userId: string | number, body: unknown) => api<T>(`/api/users/${userId}/active`, { method: 'POST', body });

/** POST /api/users/attach-admin */
export const attachAdmin = <T = unknown>(body: unknown) => api<T>('/api/users/attach-admin', { method: 'POST', body });

/** Изменить сотрудника (PUT /api/users/{id}) или создать (POST /api/users), если id нет */
export const saveUser = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/users/${id}`, { method: 'PUT', body }) : api<T>('/api/users', { method: 'POST', body });
