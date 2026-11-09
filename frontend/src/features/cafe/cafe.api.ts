import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: cafeApi.fn<Тип>(…) */

/** GET /api/cafe/settings */
export const getSettings = <T = unknown>() => api<T>('/api/cafe/settings');

/** PUT /api/cafe/settings */
export const updateSettings = <T = unknown>(body: unknown) => api<T>('/api/cafe/settings', { method: 'PUT', body });

/** GET /api/cafe/tables?all=1 */
export const listTables = <T = unknown>() => api<T>('/api/cafe/tables?all=1');

/** GET /api/cafe/orders/{orderId} */
export const getOrder = <T = unknown>(orderId: string | number) => api<T>(`/api/cafe/orders/${orderId}`);

/** GET /api/cafe/board */
export const loadBoard = <T = unknown>() => api<T>('/api/cafe/board');

/** POST /api/cafe/orders */
export const createOrder = <T = unknown>(body: unknown) => api<T>('/api/cafe/orders', { method: 'POST', body });

/** GET /api/cafe/kitchen */
export const loadKitchen = <T = unknown>() => api<T>('/api/cafe/kitchen');

/** POST /api/cafe/items/{itemId}/status */
export const setItemStatus = <T = unknown>(itemId: string | number, body: unknown) => api<T>(`/api/cafe/items/${itemId}/status`, { method: 'POST', body });

/** POST /api/cafe/orders/{orderId}/pay */
export const payOrder = <T = unknown>(orderId: string | number, body: unknown) => api<T>(`/api/cafe/orders/${orderId}/pay`, { method: 'POST', body });

/** Изменить стол (PUT /api/cafe/tables/{id}) или создать (POST /api/cafe/tables), если id нет */
export const saveTable = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/cafe/tables/${id}`, { method: 'PUT', body }) : api<T>('/api/cafe/tables', { method: 'POST', body });

/** Запрос к заказу кафе: путь после /api/cafe (например /orders/5/items) и метод */
export const orderRequest = <T = unknown>(path: string, method: string, body: unknown) => api<T>(`/api/cafe${path}`, { method, body });

/** GET /api/cafe/reservations?date= — брони дня */
export const listReservations = <T = unknown>(date: string) => api<T>(`/api/cafe/reservations?date=${date}`);
/** Создать (POST) или изменить (PUT) бронь */
export const saveReservation = <T = unknown>(id: number | null, body: unknown) =>
  id ? api<T>(`/api/cafe/reservations/${id}`, { method: 'PUT', body }) : api<T>('/api/cafe/reservations', { method: 'POST', body });
/** Гость пришёл / не пришёл / отменить */
export const reservationAction = <T = unknown>(id: number, action: 'arrive' | 'no-show' | 'cancel', body: unknown = {}) =>
  api<T>(`/api/cafe/reservations/${id}/${action}`, { method: 'POST', body });
