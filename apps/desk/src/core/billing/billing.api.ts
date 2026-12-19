import { api } from '../../shared/api';

/** Запросы раздела к серверу (модуль billing): подписка бизнеса, тарифы и оплаты у администратора системы */

/** GET /api/billing — подписка своего бизнеса */
export const loadSubscription = <T = unknown>() => api<T>('/api/billing');

/** GET /api/platform/billing — настройки регистрации и тарифы */
export const loadPlatformBilling = <T = unknown>() => api<T>('/api/platform/billing');

/** PUT /api/platform/billing/settings */
export const saveSettings = <T = unknown>(body: unknown) => api<T>('/api/platform/billing/settings', { method: 'PUT', body });

/** POST /api/platform/billing/plans или PUT …/plans/{id} */
export const savePlan = <T = unknown>(id: number | null, body: unknown) =>
  api<T>(id ? `/api/platform/billing/plans/${id}` : '/api/platform/billing/plans', { method: id ? 'PUT' : 'POST', body });

/** DELETE /api/platform/billing/plans/{id} */
export const removePlan = <T = unknown>(id: number) => api<T>(`/api/platform/billing/plans/${id}`, { method: 'DELETE' });

/** GET /api/platform/billing/businesses/{id}/payments */
export const businessPayments = <T = unknown>(businessId: number) => api<T>(`/api/platform/billing/businesses/${businessId}/payments`);

/** POST /api/platform/billing/businesses/{id}/payments — принять оплату подписки */
export const recordPayment = <T = unknown>(businessId: number, body: unknown) => api<T>(`/api/platform/billing/businesses/${businessId}/payments`, { method: 'POST', body });

/** PUT /api/platform/billing/businesses/{id}/access — без ограничения или новый срок пробного периода */
export const setAccess = <T = unknown>(businessId: number, body: unknown) => api<T>(`/api/platform/billing/businesses/${businessId}/access`, { method: 'PUT', body });

/** PUT /api/platform/billing/prices — цены модулей */
export const savePrices = <T = unknown>(prices: unknown[]) => api<T>('/api/platform/billing/prices', { method: 'PUT', body: { prices } });

/** GET /api/platform/billing/businesses/{id}/quote — сколько платит бизнес (ядро + модули) */
export const businessQuote = <T = unknown>(businessId: number) => api<T>(`/api/platform/billing/businesses/${businessId}/quote`);
