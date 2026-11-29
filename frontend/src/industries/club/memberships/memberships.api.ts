import { api } from '../../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: membershipsApi.fn<Тип>(…) */

/** GET /api/memberships/plans — тарифы абонементов (управляющему — и скрытые) */
export const listPlans = <T = unknown>() => api<T>('/api/memberships/plans');

/** Изменить тариф (PUT /api/memberships/plans/{id}) или создать (POST), если id нет */
export const savePlan = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/memberships/plans/${id}`, { method: 'PUT', body }) : api<T>('/api/memberships/plans', { method: 'POST', body });

/** GET /api/memberships?q= — проданные абонементы, действующие сверху */
export const listMemberships = <T = unknown>(q: string) => api<T>(`/api/memberships?q=${encodeURIComponent(q)}`);

/** GET /api/memberships/customers/{id} — абонементы клиента */
export const customerMemberships = <T = unknown>(customerId: number) => api<T>(`/api/memberships/customers/${customerId}`);

/** POST /api/memberships/sell — продать абонемент (деньги — предоплата в кассу) */
export const sell = <T = unknown>(body: unknown) => api<T>('/api/memberships/sell', { method: 'POST', body });

/** POST /api/memberships/{id}/cancel — отменить с возвратом за остаток */
export const cancel = <T = unknown>(id: number, body: unknown) => api<T>(`/api/memberships/${id}/cancel`, { method: 'POST', body });
