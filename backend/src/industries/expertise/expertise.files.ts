import { HttpError } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import type { FileOwner } from '../../core/files/index.js';

/**
 * Фото и документы дела автоэкспертизы (повреждения, документы на автомобиль, паспорт заказчика).
 * Смотрят: офис, касса, отчёты и назначенный эксперт. Прикладывают: офис и назначенный эксперт, пока дело не закрыто.
 * Чужое дело эксперту — «не найдено», как в списке дел.
 */
export const expertiseFiles: FileOwner = {
  refType: 'expertise_case',
  module: 'expertise',
  maxFiles: 80,
  // Фото входят в заключение: любое изменение файлов — дело изменено (для «изменено после скачивания»)
  async touch(db, refId) {
    await db.query('UPDATE expertise_cases SET updated_at = now() WHERE id = $1', [refId]);
  },
  async access(db, user, refId, mode) {
    const { rows } = await db.query<{ expert_id: number | null; status: string }>('SELECT expert_id, status FROM expertise_cases WHERE id = $1', [refId]);
    const c = rows[0];
    if (!c) throw new HttpError(404, 'Дело не найдено');
    const own = can(user, 'expertise.own') && c.expert_id === user.id;
    if (mode === 'read') {
      if (!(can(user, 'expertise.manage') || can(user, 'expertise.pay') || can(user, 'reports.view') || own)) throw new HttpError(404, 'Дело не найдено');
      return;
    }
    if (!(can(user, 'expertise.manage') || own)) throw new HttpError(404, 'Дело не найдено');
    if (c.status === 'issued' || c.status === 'cancelled') throw new HttpError(400, 'Дело закрыто — файлы менять нельзя', 'CLOSED');
  },
};
