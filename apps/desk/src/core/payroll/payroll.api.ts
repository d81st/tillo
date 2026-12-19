import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: payrollApi.fn<Тип>(…) */

/** GET /api/payroll?month=ГГГГ-ММ — расчёт всех сотрудников за месяц */
export const loadPayroll = <T = unknown>(month: string) => api<T>(`/api/payroll?month=${month}`);

/** GET /api/payroll/me?month=ГГГГ-ММ — своя зарплата */
export const loadMine = <T = unknown>(month: string) => api<T>(`/api/payroll/me?month=${month}`);

/** PUT /api/payroll/staff/:userId — ставки: оклад в месяц и за смену */
export const saveRates = <T = unknown>(userId: number, body: unknown) => api<T>(`/api/payroll/staff/${userId}`, { method: 'PUT', body });

/** POST /api/payroll/entries — премия, штраф, аванс или выплата */
export const addEntry = <T = unknown>(body: unknown) => api<T>('/api/payroll/entries', { method: 'POST', body });

/** POST /api/payroll/entries/:id/void — отменить запись (деньги возвращаются в кассу) */
export const voidEntry = <T = unknown>(entryId: number) => api<T>(`/api/payroll/entries/${entryId}/void`, { method: 'POST', body: {} });
