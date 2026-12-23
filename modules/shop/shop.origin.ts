import type { SaleOrigin } from '@hub/kit';

/** Чек заказа удалили на кассе — заказ снова ждёт оплаты: его оплатят заново или отменят */
export const shopSaleOrigin: SaleOrigin = {
  async deleted(db, saleId) {
    await db.query(`UPDATE shop_orders SET status = 'open', total = NULL, sale_id = NULL, shift_id = NULL, closed_at = NULL WHERE sale_id = $1`, [saleId]);
  },
};
