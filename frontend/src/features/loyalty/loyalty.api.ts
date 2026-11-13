import { api } from '../../shared/api';
import type { CustomerLoyalty, LoyaltyStatus } from './loyalty.types';

/** Включена ли программа (видно любому сотруднику) */
export const status = () => api<LoyaltyStatus>('/api/loyalty/status');
/** Баланс клиента; base — сумма счёта, чтобы сервер посчитал, сколько можно списать */
export const customer = (id: number, base?: number) => api<CustomerLoyalty>(`/api/loyalty/customers/${id}${base !== undefined ? `?base=${Math.max(0, Math.floor(base))}` : ''}`);
export const adjust = (id: number, body: unknown) => api<CustomerLoyalty>(`/api/loyalty/customers/${id}/adjust`, { method: 'POST', body });
export const settings = <T = unknown>() => api<T>('/api/loyalty/settings');
export const saveSettings = <T = unknown>(body: unknown) => api<T>('/api/loyalty/settings', { method: 'PUT', body });
