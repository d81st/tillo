import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: reportsApi.fn<Тип>(…) */

/** GET /api/reports?from={from}&to={to} */
export const loadReport = <T = unknown>(from: unknown, to: unknown) => api<T>(`/api/reports?from=${from}&to=${to}`);

/** GET /api/reports?{query} */
export const loadReportByQuery = <T = unknown>(query: unknown) => api<T>(`/api/reports?${query}`);

/** GET /api/reports/details?{query}&{details} */
export const loadReportDetails = <T = unknown>(query: unknown, details: unknown) => api<T>(`/api/reports/details?${query}&${details}`);

/** GET /api/reports?from={from}&to={to}&brief=1 */
export const loadBrief = <T = unknown>(from: unknown, to: unknown) => api<T>(`/api/reports?from=${from}&to=${to}&brief=1`);

/** GET /api/reports/activity?limit=12 */
export const loadActivity = <T = unknown>() => api<T>('/api/reports/activity?limit=12');
