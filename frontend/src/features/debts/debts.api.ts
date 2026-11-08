import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: debtsApi.fn<Тип>(…) */

/** GET /api/debts/customers/{customerId} */
export const customerLedger = <T = unknown>(customerId: string | number) => api<T>(`/api/debts/customers/${customerId}`);

/** GET /api/debts/calls */
export const listCalls = <T = unknown>() => api<T>('/api/debts/calls');

/** POST /api/debts/customers/{customerId}/reminded */
export const markReminded = <T = unknown>(customerId: string | number, body: unknown) => api<T>(`/api/debts/customers/${customerId}/reminded`, { method: 'POST', body });

/** GET /api/debts/debtors?status={status}&sort={sort}&q={q} */
export const listDebtors = <T = unknown>(status: unknown, sort: unknown, q: unknown) => api<T>(`/api/debts/debtors?status=${status}&sort=${sort}&q=${q}`);

/** POST /api/debts/customers/{customerId}/writeoff */
export const writeOff = <T = unknown>(customerId: string | number, body: unknown) => api<T>(`/api/debts/customers/${customerId}/writeoff`, { method: 'POST', body });

/** GET /api/debts/approvals */
export const listApprovals = <T = unknown>() => api<T>('/api/debts/approvals');

/** POST /api/debts/approvals/approve */
export const approvePayments = <T = unknown>(body: unknown) => api<T>('/api/debts/approvals/approve', { method: 'POST', body });

/** POST /api/debts/approvals/{approvalId}/dispute */
export const disputePayment = <T = unknown>(approvalId: string | number, body: unknown) => api<T>(`/api/debts/approvals/${approvalId}/dispute`, { method: 'POST', body });

/** POST /api/debts */
export const createDebt = <T = unknown>(body: unknown) => api<T>('/api/debts', { method: 'POST', body });

/** POST /api/debts/customers/{customerId}/pay */
export const payDebt = <T = unknown>(customerId: string | number, body: unknown) => api<T>(`/api/debts/customers/${customerId}/pay`, { method: 'POST', body });

/** POST /api/debts/payments/{paymentId}/void */
export const voidPayment = <T = unknown>(paymentId: string | number, body: unknown) => api<T>(`/api/debts/payments/${paymentId}/void`, { method: 'POST', body });

/** POST /api/debts/{debtId}/correct */
export const correctDebt = <T = unknown>(debtId: string | number, body: unknown) => api<T>(`/api/debts/${debtId}/correct`, { method: 'POST', body });
