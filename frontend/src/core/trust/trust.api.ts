import { api } from '../../shared/api';
import type { CustomerTrust, TrustSettings } from './trust.types';

export const customer = (id: number) => api<CustomerTrust>(`/api/trust/customers/${id}`);
export const adjust = (id: number, body: { delta: number; reason: string }) => api<CustomerTrust>(`/api/trust/customers/${id}/adjust`, { method: 'POST', body });
export const settings = () => api<TrustSettings>('/api/trust/settings');
export const saveSettings = (body: unknown) => api<TrustSettings>('/api/trust/settings', { method: 'PUT', body });
