import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: customersApi.fn<Тип>(…) */

/** GET /api/customers?limit=200&q={q} */
export const listCustomers = <T = unknown>(q: unknown) => api<T>(`/api/customers?limit=200&q=${q}`);

/** GET /api/customers/{customerId} */
export const getCustomer = <T = unknown>(customerId: string | number) => api<T>(`/api/customers/${customerId}`);

/** POST /api/customers/{id}/adopt — клиент другого бизнеса группы: завести его карточку здесь */
export const adoptCustomer = <T = unknown>(customerId: number) => api<T>(`/api/customers/${customerId}/adopt`, { method: 'POST', body: {} });

/** GET /api/customers?q={q}&limit=6 */
export const searchCustomers = <T = unknown>(q: unknown) => api<T>(`/api/customers?q=${q}&limit=6`);

/** Изменить клиента (PUT /api/customers/{id}) или создать (POST /api/customers), если id нет */
export const saveCustomer = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/customers/${id}`, { method: 'PUT', body }) : api<T>('/api/customers', { method: 'POST', body });
