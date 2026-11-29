import { api } from '../../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: stationsApi.fn<Тип>(…) */

/** GET /api/stations */
export const listStations = <T = unknown>() => api<T>('/api/stations');

/** GET /api/sessions?{p1} */
export const listSessionsByQuery = <T = unknown>(p1: unknown) => api<T>(`/api/sessions?${p1}`);

/** POST /api/sessions/quote */
export const quoteSession = <T = unknown>(body: unknown) => api<T>('/api/sessions/quote', { method: 'POST', body });

/** POST /api/sessions/start */
export const startSession = <T = unknown>(body: unknown) => api<T>('/api/sessions/start', { method: 'POST', body });

/** POST /api/sessions/{sessionId}/move */
export const moveSession = <T = unknown>(sessionId: string | number, body: unknown) => api<T>(`/api/sessions/${sessionId}/move`, { method: 'POST', body });

/** POST /api/sessions/{sessionId}/{p2} */
export const sessionAction = <T = unknown>(sessionId: string | number, p2: unknown, body: unknown) => api<T>(`/api/sessions/${sessionId}/${p2}`, { method: 'POST', body });

/** POST /api/sessions/{sessionId}/extend */
export const extendSession = <T = unknown>(sessionId: string | number, body: unknown) => api<T>(`/api/sessions/${sessionId}/extend`, { method: 'POST', body });

/** POST /api/sessions/{sessionId}/unextend */
export const unextendSession = <T = unknown>(sessionId: string | number, body: unknown) => api<T>(`/api/sessions/${sessionId}/unextend`, { method: 'POST', body });

/** GET /api/sessions/{sessionId} */
export const getSession = <T = unknown>(sessionId: string | number) => api<T>(`/api/sessions/${sessionId}`);

/** POST /api/sessions/{sessionId}/cancel */
export const cancelSession = <T = unknown>(sessionId: string | number, body: unknown) => api<T>(`/api/sessions/${sessionId}/cancel`, { method: 'POST', body });

/** DELETE /api/stations/{stationId} */
/** POST /api/stations/bulk — сразу несколько точек: «PS 1»…«PS 10» */
export const createStations = <T = unknown>(body: unknown) => api<T>('/api/stations/bulk', { method: 'POST', body });

export const removeStation = <T = unknown>(stationId: string | number) => api<T>(`/api/stations/${stationId}`, { method: 'DELETE' });

/** GET /api/sessions?from={from}&to={to}&status=closed&limit=200 */
export const listClosedSessions = <T = unknown>(from: unknown, to: unknown) => api<T>(`/api/sessions?from=${from}&to=${to}&status=closed&limit=200`);

/** Изменить точку (PUT /api/stations/{id}) или создать (POST /api/stations), если id нет */
export const saveStation = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/stations/${id}`, { method: 'PUT', body }) : api<T>('/api/stations', { method: 'POST', body });
