import { api } from '../../shared/api';
import type { __PASCAL__List, __PASCAL__Item, __PASCAL__Status } from './__KEY__.types';

/** Запросы раздела к серверу (/api/__KEY__) */

export const list = (status?: __PASCAL__Status, q?: string) => {
  const s = new URLSearchParams(Object.entries({ status, q }).filter((e): e is [string, string] => !!e[1])).toString();
  return api<__PASCAL__List>(`/api/__KEY__/items${s ? `?${s}` : ''}`);
};
export const save = (id: number | null | undefined, body: unknown) =>
  api<__PASCAL__Item>(id ? `/api/__KEY__/items/${id}` : '/api/__KEY__/items', { method: id ? 'PUT' : 'POST', body });
export const setStatus = (id: number, status: __PASCAL__Status) => api<__PASCAL__Item>(`/api/__KEY__/items/${id}/status`, { method: 'POST', body: { status } });
export const pay = (id: number, body: unknown) => api<__PASCAL__Item>(`/api/__KEY__/items/${id}/pay`, { method: 'POST', body });
