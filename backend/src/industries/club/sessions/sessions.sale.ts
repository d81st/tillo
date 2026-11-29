import { HttpError } from '../../../middleware/errors.js';
import { assertPerm } from '../../../middleware/auth.js';
import type { SaleHolder } from '../../../core/sales/index.js';

/** Бар на столе клуба: товар в чек активной сессии — оплатят при закрытии вместе со временем */
export const sessionSaleHolder: SaleHolder = {
  type: 'session',
  module: 'stations',
  legacyField: 'sessionId',
  together: 'с сессией',
  labelSql: '(SELECT st.name FROM sessions x JOIN stations st ON st.id = x.station_id WHERE x.id = s.ref_id)',
  async attach(db, id, user) {
    assertPerm(user, 'bar.sell', 'Недостаточно прав для этого действия');
    const s = await db.query(`SELECT 1 FROM sessions WHERE id = $1 AND status = 'active' FOR UPDATE`, [id]);
    if (!s.rowCount) throw new HttpError(400, 'На этой точке нет активной сессии', 'NOT_ACTIVE');
  },
};
