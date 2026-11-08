import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: accountApi.fn<Тип>(…) */

/** GET /api/account/overview?from={from}&to={to} */
export const loadOverview = <T = unknown>(from: unknown, to: unknown) => api<T>(`/api/account/overview?from=${from}&to=${to}`);

/** POST /api/account/businesses */
export const createBusiness = <T = unknown>(body: unknown) => api<T>('/api/account/businesses', { method: 'POST', body });

/** POST /api/account/link */
export const linkAccount = <T = unknown>(body: unknown) => api<T>('/api/account/link', { method: 'POST', body });
