import type { SaleOrigin } from '@hub/kit';

/** Чек стола удалили — заказ отменён: за столом уже могут сидеть другие, открывать его заново нельзя */
export const cafeSaleOrigin: SaleOrigin = {
  async deleted(db, saleId, reason) {
    await db.query(`UPDATE cafe_orders SET status = 'cancelled', tip_amount = 0, cancel_reason = $2 WHERE sale_id = $1`, [saleId, `Чек удалён${reason ? `: ${reason}` : ''}`.slice(0, 200)]);
  },
};
