import type { Industry } from './types';

/** Слова на экране по отрасли: в магазине «Бар» — это «Касса», «бар сегодня» — «продажи сегодня» */
export interface Terms {
  /** Раздел товаров в меню */
  bar: string;
  barToday: string;
  /** Куда продают: «на баре» / «в зале» */
  onBar: string;
  /** Деньги от продаж товаров: «Бар» / «Продажи» / «Заказы» / «Товары» */
  sales: string;
  /** Строка кассы смены: «Бар (отдельные продажи)» */
  salesLine: string;
  /** Себестоимость проданного */
  cost: string;
  /** Пересчёт товара при сдаче смены */
  revision: string;
}

export function termsFor(industry: Industry): Terms {
  if (industry === 'shop') {
    return { bar: 'Касса', barToday: 'Продажи сегодня', onBar: 'в зале', sales: 'Продажи', salesLine: 'Продажи', cost: 'Себестоимость продаж', revision: 'Пересчёт товара' };
  }
  if (industry === 'cafe') {
    return { bar: 'Меню', barToday: 'Продажи сегодня', onBar: 'в наличии', sales: 'Заказы', salesLine: 'Заказы и продажи', cost: 'Себестоимость блюд', revision: 'Пересчёт остатков' };
  }
  if (industry === 'salon') {
    return { bar: 'Товары', barToday: 'Товары сегодня', onBar: 'в наличии', sales: 'Товары', salesLine: 'Товары (отдельные продажи)', cost: 'Себестоимость товаров', revision: 'Пересчёт товара' };
  }
  return { bar: 'Бар', barToday: 'Бар сегодня', onBar: 'на баре', sales: 'Бар', salesLine: 'Бар (отдельные продажи)', cost: 'Себестоимость бара', revision: 'Ревизия бара' };
}
