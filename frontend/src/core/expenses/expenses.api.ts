import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: expensesApi.fn<Тип>(…) */

/** GET /api/expenses?shiftId={shiftId} */
export const listShiftExpenses = <T = unknown>(shiftId: unknown) => api<T>(`/api/expenses?shiftId=${shiftId}`);

/** GET /api/expenses?from={from}&to={to}{p3} */
export const listExpenses = <T = unknown>(from: unknown, to: unknown, p3: unknown) => api<T>(`/api/expenses?from=${from}&to=${to}${p3}`);

/** DELETE /api/expenses/{expensId} */
export const removeExpense = <T = unknown>(expensId: string | number) => api<T>(`/api/expenses/${expensId}`, { method: 'DELETE' });

/** POST /api/expenses */
export const createExpense = <T = unknown>(body: unknown) => api<T>('/api/expenses', { method: 'POST', body });
