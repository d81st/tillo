import { fn } from '@hub/kit';
import { listAuditSchema } from './audit.schema.js';
import { listAuditLog } from './audit.service.js';

/**
 * Серверные функции журнала действий (учебник, глава 12). Журнал только читают: записи в него делают сами
 * разделы (`audit()` из набора модуля), новые записи экран узнаёт по теме audit.
 */
export const auditFns = {
  /** Журнал: новые сверху, с отбором по разделу, сотруднику и тексту */
  list: fn
    .meta({ perms: ['audit.view'] })
    .route({ method: 'GET' })
    .input(listAuditSchema)
    .handler(({ input }) => listAuditLog(input)),
};
