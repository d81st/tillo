import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: pultApi.fn<Тип>(…) */

/** GET /api/announcements */
export const listAnnouncements = <T = unknown>() => api<T>('/api/announcements');

/** POST /api/announcements */
export const createAnnouncement = <T = unknown>(body: unknown) => api<T>('/api/announcements', { method: 'POST', body });

/** DELETE /api/announcements/{announcementId} */
export const removeAnnouncement = <T = unknown>(announcementId: string | number) => api<T>(`/api/announcements/${announcementId}`, { method: 'DELETE' });
