import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: auditApi.fn<Тип>(…) */

/** GET /api/audit?limit={limit}&entity={entity}&q={q} */
export const loadAudit = <T = unknown>(limit: unknown, entity: unknown, q: unknown) => api<T>(`/api/audit?limit=${limit}&entity=${entity}&q=${q}`);
