import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: shopApi.fn<Тип>(…) */

/** GET /api/shop/orders */
export const listOrders = <T = unknown>() => api<T>('/api/shop/orders');

/** POST /api/shop/orders/{orderId}/pay */
export const payOrder = <T = unknown>(orderId: string | number, body: unknown) => api<T>(`/api/shop/orders/${orderId}/pay`, { method: 'POST', body });

/** POST /api/shop/orders/{orderId}/cancel */
export const cancelOrder = <T = unknown>(orderId: string | number, body: unknown) => api<T>(`/api/shop/orders/${orderId}/cancel`, { method: 'POST', body });

/** GET /api/shop/settings — заказы из Telegram-бота: включены ли и ссылка для клиентов */
export const getSettings = <T = unknown>() => api<T>('/api/shop/settings');

/** PUT /api/shop/settings */
export const saveSettings = <T = unknown>(body: unknown) => api<T>('/api/shop/settings', { method: 'PUT', body });

/** POST /api/shop/orders */
export const createOrder = <T = unknown>(body: unknown) => api<T>('/api/shop/orders', { method: 'POST', body });
