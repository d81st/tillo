import { api } from '../../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: bookingsApi.fn<Тип>(…) */

/** GET /api/bookings/customers/{customerId} */
export const customerBookings = <T = unknown>(customerId: string | number) => api<T>(`/api/bookings/customers/${customerId}`);

/** GET /api/bookings?date={date} */
export const listBookings = <T = unknown>(date: unknown) => api<T>(`/api/bookings?date=${date}`);

/** GET /api/bookings/month?month={month} */
export const monthCounts = <T = unknown>(month: unknown) => api<T>(`/api/bookings/month?month=${month}`);

/** POST /api/bookings/{bookingId}/cancel */
export const cancelBooking = <T = unknown>(bookingId: string | number, body: unknown) => api<T>(`/api/bookings/${bookingId}/cancel`, { method: 'POST', body });

/** POST /api/bookings/{bookingId}/no-show */
export const markNoShow = <T = unknown>(bookingId: string | number) => api<T>(`/api/bookings/${bookingId}/no-show`, { method: 'POST' });

/** Изменить бронь (PUT /api/bookings/{id}) или создать (POST /api/bookings), если id нет */
export const saveBooking = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/bookings/${id}`, { method: 'PUT', body }) : api<T>('/api/bookings', { method: 'POST', body });
