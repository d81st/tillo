import { api, apiBlob } from '../../shared/api';
import type { CarClass, NormColumn } from '@expertise-valuation';
import type { ExpertiseCase, ExpertiseDetail, ExpertiseExpert, ExpertiseList, ExpertiseStatus, NormsResponse } from './expertise.types';

/** Запросы раздела к серверу (/api/expertise) */

export const list = (status?: ExpertiseStatus, q?: string) => {
  const s = new URLSearchParams(Object.entries({ status, q }).filter((e): e is [string, string] => !!e[1])).toString();
  return api<ExpertiseList>(`/api/expertise/cases${s ? `?${s}` : ''}`);
};
export const experts = (all = false) => api<ExpertiseExpert[]>(`/api/expertise/experts${all ? '?all=1' : ''}`);
export const addExpert = (name: string) => api<ExpertiseExpert>('/api/expertise/experts', { method: 'POST', body: { name } });
export const saveExpert = (id: number, body: { name: string; active: boolean }) => api<ExpertiseExpert>(`/api/expertise/experts/${id}`, { method: 'PUT', body });
export const removeExpert = (id: number) => api<{ ok: true }>(`/api/expertise/experts/${id}`, { method: 'DELETE' });
export const save = (id: number | null | undefined, body: unknown) =>
  api<ExpertiseCase>(id ? `/api/expertise/cases/${id}` : '/api/expertise/cases', { method: id ? 'PUT' : 'POST', body });
export const setStatus = (id: number, status: ExpertiseStatus) => api<ExpertiseCase>(`/api/expertise/cases/${id}/status`, { method: 'POST', body: { status } });
export const pay = (id: number, body: unknown) => api<ExpertiseCase>(`/api/expertise/cases/${id}/pay`, { method: 'POST', body });

export const detail = (id: number) => api<ExpertiseDetail>(`/api/expertise/cases/${id}`);
/** Автосохранение: уходит только изменённое; списки заменяются целиком */
export const saveDetails = (id: number, patch: { basics?: object; details?: object }) => api<ExpertiseDetail>(`/api/expertise/cases/${id}/details`, { method: 'PATCH', body: patch });
export const norms = (q: { model?: string; carClass?: CarClass | null; column?: NormColumn | null }) => {
  const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
  return api<NormsResponse>(`/api/expertise/norms${s ? `?${s}` : ''}`);
};

/** Заключение в Word. `check` — скачать для проверки: выдачей не считается */
export const conclusion = (id: number, check = false) => apiBlob(`/api/expertise/cases/${id}/conclusion${check ? '?check=1' : ''}`);

/** Названия и цены запчастей из прошлых дел бизнеса (по модели — в первую очередь) */
export const partSuggestions = (model: string) => api<Array<{ name: string; price: number; uses: number }>>(`/api/expertise/part-suggestions?model=${encodeURIComponent(model)}`);

/** История дела: принято, правки, статусы, оплата, скачивание заключения */
export const events = (id: number) => api<Array<{ at: string; by: string; text: string }>>(`/api/expertise/cases/${id}/events`);
