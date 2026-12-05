import { api, apiBinary, apiBlob } from '../../shared/api';
import type { TemplateView } from './documents.types';

/** Шаблоны документов бизнеса (/api/documents) */
export const list = () => api<TemplateView[]>('/api/documents');
export const upload = (kind: string, file: Blob, name: string) =>
  apiBinary<TemplateView>(`/api/documents/${kind}/template`, file, 'application/octet-stream', { 'X-File-Name': encodeURIComponent(name) }, 'PUT');
export const reset = (kind: string) => api<TemplateView>(`/api/documents/${kind}/template`, { method: 'DELETE' });
export const template = (kind: string) => apiBlob(`/api/documents/${kind}/template`);
export const sample = (kind: string) => apiBlob(`/api/documents/${kind}/sample`);

/** Отдать файл пользователю (скачивание из браузера) */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  // Убираем не сразу: часть браузеров берёт имя файла уже после щелчка
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 10_000);
}
