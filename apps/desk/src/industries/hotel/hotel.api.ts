import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: hotelApi.fn<Тип>(…) */

/** GET /api/hotel/board */
export const loadBoard = <T = unknown>() => api<T>('/api/hotel/board');

/** POST /api/hotel/rooms */
export const createRoom = <T = unknown>(body: unknown) => api<T>('/api/hotel/rooms', { method: 'POST', body });

/** POST /api/hotel/stays */
export const createStay = <T = unknown>(body: unknown) => api<T>('/api/hotel/stays', { method: 'POST', body });

/** POST /api/hotel/groups */
export const createGroup = <T = unknown>(body: unknown) => api<T>('/api/hotel/groups', { method: 'POST', body });

/** POST /api/hotel/stays/{stayId}/prepay */
export const prepayStay = <T = unknown>(stayId: string | number, body: unknown) => api<T>(`/api/hotel/stays/${stayId}/prepay`, { method: 'POST', body });

/** GET /api/hotel/stays/{stayId}/charges */
export const listCharges = <T = unknown>(stayId: string | number) => api<T>(`/api/hotel/stays/${stayId}/charges`);

/** POST /api/hotel/stays/{stayId}/charges */
export const createCharge = <T = unknown>(stayId: string | number, body: unknown) => api<T>(`/api/hotel/stays/${stayId}/charges`, { method: 'POST', body });

/** DELETE /api/hotel/stays/{stayId}/charges/{chargeId} */
export const removeCharge = <T = unknown>(stayId: string | number, chargeId: string | number) => api<T>(`/api/hotel/stays/${stayId}/charges/${chargeId}`, { method: 'DELETE' });

/** POST /api/hotel/stays/{stayId}/checkout */
export const checkoutStay = <T = unknown>(stayId: string | number, body: unknown) => api<T>(`/api/hotel/stays/${stayId}/checkout`, { method: 'POST', body });

/** POST /api/hotel/stays/{stayId}/cancel */
export const cancelStay = <T = unknown>(stayId: string | number, body: unknown) => api<T>(`/api/hotel/stays/${stayId}/cancel`, { method: 'POST', body });

/** POST /api/hotel/stays/check-in-group — заселить группу одним действием */
export const checkInGroup = <T = unknown>(stayIds: number[]) => api<T>('/api/hotel/stays/check-in-group', { method: 'POST', body: { stayIds } });

/** POST /api/hotel/stays/{id}/check-in — заезд с ресепшена */
export const checkInStay = <T = unknown>(stayId: number) => api<T>(`/api/hotel/stays/${stayId}/check-in`, { method: 'POST', body: {} });

/** POST /api/hotel/rooms/{id}/clean — номер убран */
export const cleanRoom = <T = unknown>(roomId: number) => api<T>(`/api/hotel/rooms/${roomId}/clean`, { method: 'POST', body: {} });

/** GET /api/hotel/seasons */
export const listSeasons = <T = unknown>() => api<T>('/api/hotel/seasons');
/** POST /api/hotel/seasons */
export const saveSeason = <T = unknown>(body: unknown) => api<T>('/api/hotel/seasons', { method: 'POST', body });
/** POST /api/hotel/seasons/{id}/hide */
export const hideSeason = <T = unknown>(id: number) => api<T>(`/api/hotel/seasons/${id}/hide`, { method: 'POST', body: {} });
