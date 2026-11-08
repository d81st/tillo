import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: platformApi.fn<Тип>(…) */

/** PUT /api/platform/clubs/{clubId} */
export const updateClub = <T = unknown>(clubId: string | number, body: unknown) => api<T>(`/api/platform/clubs/${clubId}`, { method: 'PUT', body });

/** POST /api/platform/clubs */
export const createClub = <T = unknown>(body: unknown) => api<T>('/api/platform/clubs', { method: 'POST', body });

/** GET /api/platform/security */
export const loadSecurity = <T = unknown>() => api<T>('/api/platform/security');

/** GET /api/platform/clubs */
export const listClubs = <T = unknown>() => api<T>('/api/platform/clubs');

/** POST /api/platform/clubs/{clubId}/reset-owner-password */
export const resetOwnerPassword = <T = unknown>(clubId: string | number) => api<T>(`/api/platform/clubs/${clubId}/reset-owner-password`, { method: 'POST' });

/** POST /api/platform/clubs/{clubId}/unblock */
export const unblockClub = <T = unknown>(clubId: string | number) => api<T>(`/api/platform/clubs/${clubId}/unblock`, { method: 'POST' });

/** POST /api/platform/clubs/{clubId}/block */
export const blockClub = <T = unknown>(clubId: string | number, body: unknown) => api<T>(`/api/platform/clubs/${clubId}/block`, { method: 'POST', body });
