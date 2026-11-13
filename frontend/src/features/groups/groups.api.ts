import { api } from '../../shared/api';

/** Запросы раздела к серверу (модуль groups): группы бизнесов владельца */

/** GET /api/groups */
export const listGroups = <T = unknown>() => api<T>('/api/groups');

/** POST /api/groups */
export const createGroup = <T = unknown>(body: unknown) => api<T>('/api/groups', { method: 'POST', body });

/** PUT /api/groups/{id} — переименовать */
export const renameGroup = <T = unknown>(id: number, body: unknown) => api<T>(`/api/groups/${id}`, { method: 'PUT', body });

/** DELETE /api/groups/{id} — распустить */
export const dissolveGroup = <T = unknown>(id: number) => api<T>(`/api/groups/${id}`, { method: 'DELETE' });

/** POST /api/groups/{id}/businesses */
export const addToGroup = <T = unknown>(id: number, businessId: number) => api<T>(`/api/groups/${id}/businesses`, { method: 'POST', body: { businessId } });

/** DELETE /api/groups/{id}/businesses/{businessId} */
export const removeFromGroup = <T = unknown>(id: number, businessId: number) => api<T>(`/api/groups/${id}/businesses/${businessId}`, { method: 'DELETE' });

/** PUT /api/groups/{id}/shares — общие функции группы */
export const setShares = <T = unknown>(id: number, shares: string[]) => api<T>(`/api/groups/${id}/shares`, { method: 'PUT', body: { shares } });
