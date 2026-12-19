import { api } from '../../shared/api';

/** Запросы раздела к серверу (модуль payments): онлайн-оплата по QR, подключения провайдеров, фискальные чеки */

/** GET /api/online-payments/config — включена ли оплата по QR */
export const onlineConfig = <T = unknown>() => api<T>('/api/online-payments/config');

/** POST /api/online-payments — заявка на оплату по QR */
export const createOnlinePayment = <T = unknown>(body: unknown) => api<T>('/api/online-payments', { method: 'POST', body });

/** GET /api/online-payments/{id} */
export const getOnlinePayment = <T = unknown>(id: number) => api<T>(`/api/online-payments/${id}`);

/** POST /api/online-payments/{id}/cancel */
export const cancelOnlinePayment = <T = unknown>(id: number) => api<T>(`/api/online-payments/${id}/cancel`, { method: 'POST' });

/** GET /api/online-payments?state= */
export const listOnlinePayments = <T = unknown>(state: 'all' | 'unused' = 'all') => api<T>(`/api/online-payments?state=${state}`);

/** GET /api/integrations */
export const getIntegrations = <T = unknown>() => api<T>('/api/integrations');

/** PUT /api/integrations/{kind} */
export const saveIntegration = <T = unknown>(kind: 'online' | 'fiscal', body: unknown) => api<T>(`/api/integrations/${kind}`, { method: 'PUT', body });

/** DELETE /api/integrations/{kind} */
export const removeIntegration = <T = unknown>(kind: 'online' | 'fiscal') => api<T>(`/api/integrations/${kind}`, { method: 'DELETE' });

/** GET /api/fiscal/receipts?status= */
export const listReceipts = <T = unknown>(status = 'all') => api<T>(`/api/fiscal/receipts?status=${status}`);

/** GET /api/fiscal/summary */
export const fiscalSummary = <T = unknown>() => api<T>('/api/fiscal/summary');

/** POST /api/fiscal/receipts/{id}/retry */
export const retryReceipt = <T = unknown>(id: number) => api<T>(`/api/fiscal/receipts/${id}/retry`, { method: 'POST' });

/** Тестовая страница «банка» открывается у гостя без входа — обычный fetch, без токена сотрудника */
async function publicCall<T>(path: string, method = 'GET'): Promise<T> {
  const r = await fetch(`/api/public/pay${path}`, { method, headers: { 'Content-Type': 'application/json' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error ?? 'Ссылка на оплату не найдена');
  return data as T;
}

/** GET /api/public/pay/test/{token} */
export const testPayPage = <T = unknown>(token: string) => publicCall<T>(`/test/${encodeURIComponent(token)}`);

/** POST /api/public/pay/test/{token}/pay | decline */
export const testPayAction = <T = unknown>(token: string, action: 'pay' | 'decline') => publicCall<T>(`/test/${encodeURIComponent(token)}/${action}`, 'POST');
