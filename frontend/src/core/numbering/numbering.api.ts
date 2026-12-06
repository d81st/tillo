import { api } from '../../shared/api';
import type { NumberingView } from './numbering.types';

export const list = () => api<NumberingView[]>('/api/numbering');
export const save = (series: string, body: { pattern: string; reset: string; strict: boolean }) => api<NumberingView>(`/api/numbering/${series}`, { method: 'PUT', body });
/** Следующий свободный номер ряда на дату («ГГГГ-ММ-ДД») */
export const next = (series: string, date: string) => api<{ number: string; pattern: string }>(`/api/numbering/${series}/next?date=${date}`);

export interface NumberInfo {
  pattern: string;
  strict: boolean;
  prefix: string;
  suffix: string;
  next: number;
  taken: number[];
}
/** Части номера на дату, свободный и занятые порядковые номера (excludeId — дело, которое правят) */
export const info = (series: string, date: string, excludeId?: number) =>
  api<NumberInfo>(`/api/numbering/${series}/info?date=${date}${excludeId ? `&exclude=${excludeId}` : ''}`);
