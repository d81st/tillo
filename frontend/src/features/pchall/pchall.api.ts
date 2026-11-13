import { api } from '../../shared/api';

/** Запросы раздела к серверу (модуль pchall): приложение ПК-зала, его компьютеры и сессии */

/** GET /api/pc-hall */
export const pcHall = <T = unknown>() => api<T>('/api/pc-hall');

/** GET /api/pc-hall/sessions?from=&to= */
export const pcSessions = <T = unknown>(query = '') => api<T>(`/api/pc-hall/sessions${query ? `?${query}` : ''}`);

/** POST /api/pc-hall/apps — подключить приложение: выдаёт код */
export const createApp = <T = unknown>(body: unknown) => api<T>('/api/pc-hall/apps', { method: 'POST', body });

/** POST /api/pc-hall/apps/{id}/code */
export const newAppCode = <T = unknown>(id: number) => api<T>(`/api/pc-hall/apps/${id}/code`, { method: 'POST', body: {} });

/** DELETE /api/pc-hall/apps/{id} */
export const revokeApp = <T = unknown>(id: number) => api<T>(`/api/pc-hall/apps/${id}`, { method: 'DELETE' });
