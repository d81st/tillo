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

/** GET /api/pc-hall/prices — прайс на сайте, цены кассы, зоны компьютеров */
export const prices = <T = unknown>() => api<T>('/api/pc-hall/prices');

/** PUT /api/pc-hall/prices — сохранить прайс: касса заберёт его при следующем обмене */
export const savePrices = <T = unknown>(body: unknown) => api<T>('/api/pc-hall/prices', { method: 'PUT', body });

/** GET /api/pc-hall/credit — лимиты долга по уровням доверия */
export const credit = <T = unknown>() => api<T>('/api/pc-hall/credit');

/** PUT /api/pc-hall/credit — сохранить лимиты: касса зала получит их при следующем обмене */
export const saveCredit = <T = unknown>(body: unknown) => api<T>('/api/pc-hall/credit', { method: 'PUT', body });
