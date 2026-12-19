import { api, apiBinary, apiBlob } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: salonApi.fn<Тип>(…) */

/** GET /api/salon/visits?date={date} */
export const listVisits = <T = unknown>(date: unknown) => api<T>(`/api/salon/visits?date=${date}`);

/** GET /api/salon/masters?date={date} */
export const listMasters = <T = unknown>(date: unknown) => api<T>(`/api/salon/masters?date=${date}`);

/** GET /api/salon/services */
export const listServices = <T = unknown>() => api<T>('/api/salon/services');

/** GET /api/salon/earnings */
export const listEarnings = <T = unknown>() => api<T>('/api/salon/earnings');

/** GET /api/salon/settings */
export const getSettings = <T = unknown>() => api<T>('/api/salon/settings');

/** PUT /api/salon/settings */
export const updateSettings = <T = unknown>(body: unknown) => api<T>('/api/salon/settings', { method: 'PUT', body });

/** GET /api/salon/passes/plans */
export const listPassPlans = <T = unknown>() => api<T>('/api/salon/passes/plans');
/** POST или PUT тарифа абонемента */
export const savePassPlan = <T = unknown>(id: number | null, body: unknown) =>
  api<T>(id ? `/api/salon/passes/plans/${id}` : '/api/salon/passes/plans', { method: id ? 'PUT' : 'POST', body });
/** GET /api/salon/passes?customerId= */
export const customerPasses = <T = unknown>(customerId: number) => api<T>(`/api/salon/passes?customerId=${customerId}`);
/** POST /api/salon/passes/sell */
export const sellPass = <T = unknown>(body: unknown) => api<T>('/api/salon/passes/sell', { method: 'POST', body });
/** GET /api/salon/gifts/lookup?code= */
export const lookupGift = <T = unknown>(code: string) => api<T>(`/api/salon/gifts/lookup?code=${encodeURIComponent(code)}`);
/** POST /api/salon/gifts/sell */
export const sellGift = <T = unknown>(body: unknown) => api<T>('/api/salon/gifts/sell', { method: 'POST', body });

/** POST /api/salon/visits/{visitId}/close */
export const closeVisit = <T = unknown>(visitId: string | number, body: unknown) => api<T>(`/api/salon/visits/${visitId}/close`, { method: 'POST', body });

/** GET /api/salon/schedules */
export const listSchedules = <T = unknown>() => api<T>('/api/salon/schedules');

/** PUT /api/salon/schedules/{scheduleId} */
export const updateSchedule = <T = unknown>(scheduleId: string | number, body: unknown) => api<T>(`/api/salon/schedules/${scheduleId}`, { method: 'PUT', body });

/** DELETE /api/salon/day-offs/{dayOffId} */
export const removeDayOff = <T = unknown>(dayOffId: string | number) => api<T>(`/api/salon/day-offs/${dayOffId}`, { method: 'DELETE' });

/** POST /api/salon/day-offs */
export const createDayOff = <T = unknown>(body: unknown) => api<T>('/api/salon/day-offs', { method: 'POST', body });

/** GET /api/salon/visits/{visitId} */
export const getVisit = <T = unknown>(visitId: string | number) => api<T>(`/api/salon/visits/${visitId}`);

/** GET /api/salon/slots?date={date}&masterId={masterId}&serviceIds={serviceIds} */
export const freeSlots = <T = unknown>(date: unknown, masterId: unknown, serviceIds: unknown) => api<T>(`/api/salon/slots?date=${date}&masterId=${masterId}&serviceIds=${serviceIds}`);

/** POST /api/salon/visits */
export const createVisit = <T = unknown>(body: unknown) => api<T>('/api/salon/visits', { method: 'POST', body });

/** GET /api/salon/earnings?{query} */
export const listEarningsFor = <T = unknown>(query: unknown) => api<T>(`/api/salon/earnings?${query}`);

/** GET /api/salon/visits */
export const listVisitsToday = <T = unknown>() => api<T>('/api/salon/visits');

/** GET /api/salon/masters */
export const listMastersToday = <T = unknown>() => api<T>('/api/salon/masters');

/** Изменить услугу (PUT /api/salon/services/{id}) или создать (POST /api/salon/services), если id нет */
export const saveService = <T = unknown>(id: number | null | undefined, body: unknown) =>
  id ? api<T>(`/api/salon/services/${id}`, { method: 'PUT', body }) : api<T>('/api/salon/services', { method: 'POST', body });

/** Действие с визитом: POST /api/salon/visits/{id}/{действие}; без действия — PUT /api/salon/visits/{id} (изменить) */
export const visitRequest = <T = unknown>(visitId: number, path: string, body: unknown) =>
  api<T>(`/api/salon/visits/${visitId}${path}`, { method: path ? 'POST' : 'PUT', body });

/** PUT /api/salon/services/:id/materials — расход материалов на услугу целиком; пустой список убирает расход */
export const saveServiceMaterials = <T = unknown>(serviceId: string | number, body: unknown) => api<T>(`/api/salon/services/${serviceId}/materials`, { method: 'PUT', body });

/** GET /api/salon/customers/:id/history */
export const clientHistory = <T = unknown>(customerId: number) => api<T>(`/api/salon/customers/${customerId}/history`);
/** POST /api/salon/customers/:id/colors */
export const addColor = <T = unknown>(customerId: number, body: unknown) => api<T>(`/api/salon/customers/${customerId}/colors`, { method: 'POST', body });
/** POST /api/salon/customers/:id/photos — уже сжатый JPEG */
export const addPhoto = <T = unknown>(customerId: number, jpeg: Blob, visitId?: number) =>
  apiBinary<T>(`/api/salon/customers/${customerId}/photos${visitId ? `?visitId=${visitId}` : ''}`, jpeg, 'image/jpeg');
/** GET /api/salon/photos/:id */
export const photoBlob = (photoId: number) => apiBlob(`/api/salon/photos/${photoId}`);
/** POST /api/salon/photos/:id/hide */
export const hidePhoto = <T = unknown>(photoId: number) => api<T>(`/api/salon/photos/${photoId}/hide`, { method: 'POST', body: {} });
