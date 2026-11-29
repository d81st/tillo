import { api } from '../../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: planApi.fn<Тип>(…) */

/** GET /api/plan */
export const loadPlan = <T = unknown>() => api<T>('/api/plan');

/** PUT /api/plan */
export const updatePlan = <T = unknown>(body: unknown) => api<T>('/api/plan', { method: 'PUT', body });
