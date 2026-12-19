import { pool } from '../db/pool.js';
import type { NativeRoutes } from './native.js';

/** Проверки «жив ли сервис» — без входа: их опрашивает Render */
export const healthRoutes: NativeRoutes = (r) => {
  // Живость процесса (не зависит от базы — иначе деплой падает при проблемах с БД)
  r.get('/', { open: true }, async () => ({ ok: true }));
  // Диагностика подключения к базе
  r.get('/db', { open: true }, async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { ok: true };
    } catch (err) {
      // Подробности — только в лог сервера: снаружи не раскрываем адрес и устройство базы
      console.error('[health/db]', err instanceof Error ? `${err.name}: ${err.message}` : err);
      reply.code(503);
      return { ok: false };
    }
  });
};
