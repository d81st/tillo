import { api, apiBinary, apiBlob } from '../../shared/api';
import type { FileItem, FilesStatus } from './files.types';

/** Вложения: фото и документы дела (/api/files). Вид дела и номер — то, к чему приложен файл */

export const status = () => api<FilesStatus>('/api/files/status');
export const list = (refType: string, refId: number) => api<FileItem[]>(`/api/files?refType=${encodeURIComponent(refType)}&refId=${refId}`);
export const upload = (refType: string, refId: number, file: Blob, name: string, caption = '') =>
  apiBinary<FileItem>(`/api/files?refType=${encodeURIComponent(refType)}&refId=${refId}${caption ? `&caption=${encodeURIComponent(caption)}` : ''}`, file, 'application/octet-stream', {
    'X-File-Name': encodeURIComponent(name),
  });
export const blob = (id: number) => apiBlob(`/api/files/${id}`);
export const setCaption = (id: number, caption: string) => api<FileItem>(`/api/files/${id}`, { method: 'PATCH', body: { caption } });
export const reorder = (refType: string, refId: number, ids: number[]) => api<FileItem[]>('/api/files/reorder', { method: 'POST', body: { refType, refId, ids } });
export const remove = (id: number) => api<{ ok: true }>(`/api/files/${id}`, { method: 'DELETE' });
