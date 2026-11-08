import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: deliveryApi.fn<Тип>(…) */

/** GET /api/delivery/orders */
export const listOrders = <T = unknown>() => api<T>('/api/delivery/orders');

/** POST /api/delivery/orders/{orderId}/advance */
export const advanceOrder = <T = unknown>(orderId: string | number, body: unknown) => api<T>(`/api/delivery/orders/${orderId}/advance`, { method: 'POST', body });
