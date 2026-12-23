import type { SaleOrigin } from '@hub/kit';

/** Чек выезда — это весь счёт гостя с предоплатой: удалить его отдельно от проживания нельзя */
export const hotelSaleOrigin: SaleOrigin = {
  async blocker(db, saleId) {
    const { rows } = await db.query('SELECT 1 FROM hotel_stays WHERE sale_id = $1', [saleId]);
    return rows.length ? 'Это счёт гостиницы: гость уже выехал, удалить его нельзя. Ошиблись с оплатой — «Гостиница» → «Выехали» → «Отменить оплату». Товары мини-бара можно вернуть через «Возврат»' : null;
  },
};
