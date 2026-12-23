import type { SaleOrigin } from '@hub/kit';

/** Чек стола удалили — заказ отменён: за столом уже могут сидеть другие, открывать его заново нельзя */
export const cafeSaleOrigin: SaleOrigin = {
  /** Обслуживание начислено на блюда — с ними и возвращается. Чаевые остаются официанту */
  async extra(db, saleId) {
    const { rows } = await db.query<{ n: string }>('SELECT service_amount AS n FROM cafe_orders WHERE sale_id = $1', [saleId]);
    return rows[0] ? { title: 'Обслуживание', amount: Number(rows[0].n) } : null;
  },
  async cooked(db, saleId) {
    return !!(await db.query('SELECT 1 FROM cafe_orders WHERE sale_id = $1', [saleId])).rowCount;
  },
  async deleted(db, saleId, reason) {
    await db.query(`UPDATE cafe_orders SET status = 'cancelled', tip_amount = 0, cancel_reason = $2 WHERE sale_id = $1`, [saleId, `Чек удалён${reason ? `: ${reason}` : ''}`.slice(0, 200)]);
  },
};
