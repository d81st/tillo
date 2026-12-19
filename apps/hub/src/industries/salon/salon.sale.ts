import { HttpError } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import type { SaleHolder } from '../../core/sales/index.js';

/** Товар в чек визита салона — оплатят вместе с услугами; мастер без права продажи — только в свой визит */
export const visitSaleHolder: SaleHolder = {
  type: 'visit',
  module: 'salon',
  legacyField: 'visitId',
  together: 'с визитом',
  async attach(db, id, user) {
    if (!user.modules.includes('salon')) throw new HttpError(403, 'Модуль «Салон» выключен', 'MODULE_OFF');
    const v = await db.query<{ master_id: number | null }>(
      `SELECT master_id FROM visits WHERE id = $1 AND status IN ('booked', 'waiting', 'in_service', 'finished') FOR UPDATE`,
      [id],
    );
    if (!v.rowCount) throw new HttpError(400, 'Визит уже оплачен или отменён', 'NOT_ACTIVE');
    if (!can(user, 'visits.manage') && !can(user, 'bar.sell') && v.rows[0].master_id !== user.id) {
      throw new HttpError(403, 'Можно добавлять товары только в свой визит', 'FORBIDDEN');
    }
  },
};
