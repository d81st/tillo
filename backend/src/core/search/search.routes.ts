import type { NativeRoutes } from '../../http/native.js';
import { search } from './search.service.js';

/** Быстрый поиск из шапки. Только чтение, только свой клуб (RLS). Родные маршруты Fastify */
export const searchRoutes: NativeRoutes = (r) => {
  r.get('/', {}, async (req) => {
    const q = (req.query as Record<string, unknown>).q;
    return search(typeof q === 'string' ? q : '', req.user!);
  });
};
