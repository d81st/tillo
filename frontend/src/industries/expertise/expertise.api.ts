import { api } from '../../shared/api';
import type { ExpertiseCase, ExpertiseExpert, ExpertiseList, ExpertiseStatus } from './expertise.types';

/** Запросы раздела к серверу (/api/expertise) */

export const list = (status?: ExpertiseStatus, q?: string) => {
  const s = new URLSearchParams(Object.entries({ status, q }).filter((e): e is [string, string] => !!e[1])).toString();
  return api<ExpertiseList>(`/api/expertise/cases${s ? `?${s}` : ''}`);
};
export const experts = () => api<ExpertiseExpert[]>('/api/expertise/experts');
export const save = (id: number | null | undefined, body: unknown) =>
  api<ExpertiseCase>(id ? `/api/expertise/cases/${id}` : '/api/expertise/cases', { method: id ? 'PUT' : 'POST', body });
export const setStatus = (id: number, status: ExpertiseStatus) => api<ExpertiseCase>(`/api/expertise/cases/${id}/status`, { method: 'POST', body: { status } });
export const pay = (id: number, body: unknown) => api<ExpertiseCase>(`/api/expertise/cases/${id}/pay`, { method: 'POST', body });
