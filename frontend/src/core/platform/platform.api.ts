import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: platformApi.fn<Тип>(…) */

/** PUT /api/platform/businesses/{businessId} */
export const updateBusiness = <T = unknown>(businessId: string | number, body: unknown) => api<T>(`/api/platform/businesses/${businessId}`, { method: 'PUT', body });

/** POST /api/platform/businesses */
export const createBusiness = <T = unknown>(body: unknown) => api<T>('/api/platform/businesses', { method: 'POST', body });

/** GET /api/platform/alerts — настроены ли сообщения о сбоях */
export const loadAlerts = <T = unknown>() => api<T>('/api/platform/alerts');

/** POST /api/platform/alerts/test — пробное сообщение в группу сбоев */
export const testAlert = <T = unknown>() => api<T>('/api/platform/alerts/test', { method: 'POST' });

/** GET /api/platform/security */
export const loadSecurity = <T = unknown>() => api<T>('/api/platform/security');

/** GET /api/platform/businesses */
export const listBusinesses = <T = unknown>() => api<T>('/api/platform/businesses');

/** POST /api/platform/businesses/{businessId}/reset-owner-password */
export const resetOwnerPassword = <T = unknown>(businessId: string | number) => api<T>(`/api/platform/businesses/${businessId}/reset-owner-password`, { method: 'POST' });

/** POST /api/platform/businesses/{businessId}/unblock */
export const unblockBusiness = <T = unknown>(businessId: string | number) => api<T>(`/api/platform/businesses/${businessId}/unblock`, { method: 'POST' });

/** POST /api/platform/businesses/{businessId}/block */
export const blockBusiness = <T = unknown>(businessId: string | number, body: unknown) => api<T>(`/api/platform/businesses/${businessId}/block`, { method: 'POST', body });
