import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: settingsApi.fn<Тип>(…) */

/** POST /api/settings/onboarding */
export const completeOnboarding = <T = unknown>(body: unknown) => api<T>('/api/settings/onboarding', { method: 'POST', body });

/** GET /api/settings/business */
export const getBusiness = <T = unknown>() => api<T>('/api/settings/business');

/** GET /api/foundation — лояльность, онлайн-оплата и фискальный чек ещё не подключены */
export const foundationStatus = <T = unknown>() => api<T>('/api/foundation');

/** GET /api/settings/packages?active=1 */
export const listActivePackages = <T = unknown>() => api<T>('/api/settings/packages?active=1');

/** PUT /api/settings/modules */
export const updateModules = <T = unknown>(body: unknown) => api<T>('/api/settings/modules', { method: 'PUT', body });

/** GET /api/telegram/info */
export const getTelegramInfo = <T = unknown>() => api<T>('/api/telegram/info');

/** GET /api/settings/rate-plans */
export const listRatePlans = <T = unknown>() => api<T>('/api/settings/rate-plans');

/** GET /api/settings/packages */
export const listPackages = <T = unknown>() => api<T>('/api/settings/packages');

/** PUT /api/settings/business */
export const updateBusiness = <T = unknown>(body: unknown) => api<T>('/api/settings/business', { method: 'PUT', body });

/** Изменить тарифный план (PUT /api/settings/rate-plans/{id}) или создать (POST /api/settings/rate-plans), если id нет */
export const saveRatePlan = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/settings/rate-plans/${id}`, { method: 'PUT', body }) : api<T>('/api/settings/rate-plans', { method: 'POST', body });

/** Изменить пакет (PUT /api/settings/packages/{id}) или создать (POST /api/settings/packages), если id нет */
export const savePackage = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/settings/packages/${id}`, { method: 'PUT', body }) : api<T>('/api/settings/packages', { method: 'POST', body });

/** DELETE /api/settings/rate-plans/{id} — использованный тариф выключается, а не удаляется */
export const removeRatePlan = <T = unknown>(id: number) => api<T>(`/api/settings/rate-plans/${id}`, { method: 'DELETE' });

/** DELETE /api/settings/packages/{id} — использованный пакет выключается, а не удаляется */
export const removePackage = <T = unknown>(id: number) => api<T>(`/api/settings/packages/${id}`, { method: 'DELETE' });
