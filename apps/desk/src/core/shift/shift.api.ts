import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: shiftApi.fn<Тип>(…) */

/** GET /api/shifts/current */
export const getCurrentShift = <T = unknown>() => api<T>('/api/shifts/current');

/** GET /api/shifts?limit=20 */
export const listShifts = <T = unknown>() => api<T>('/api/shifts?limit=20');

/** GET /api/shifts/handover */
export const getHandover = <T = unknown>() => api<T>('/api/shifts/handover');

/** POST /api/shifts/close */
export const closeShift = <T = unknown>(body: unknown) => api<T>('/api/shifts/close', { method: 'POST', body });

/** POST /api/shifts/cash-movements */
export const addCashMovement = <T = unknown>(body: unknown) => api<T>('/api/shifts/cash-movements', { method: 'POST', body });

/** POST /api/shifts/{shiftId}/confirm */
export const confirmShift = <T = unknown>(shiftId: string | number, body: unknown) => api<T>(`/api/shifts/${shiftId}/confirm`, { method: 'POST', body });

/** GET /api/shifts/{shiftId} */
export const getShift = <T = unknown>(shiftId: string | number) => api<T>(`/api/shifts/${shiftId}`);

/** POST /api/shifts/open */
export const openShift = <T = unknown>(body: unknown) => api<T>('/api/shifts/open', { method: 'POST', body });
