import type { Accessor } from 'solid-js';
import { useAuth } from './auth';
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
  /** Здесь готовят: у товара есть техкарта и сырьё */
  cooks: boolean;
  /** Товар по умолчанию делают на заказ: остатка у нового блюда нет, и продать его можно сразу */
  toOrder: boolean;
}

export function termsFor(industry: Industry): Terms {
  if (industry === 'shop') {
    return { bar: 'Касса', barToday: 'Продажи сегодня', onBar: 'в зале', sales: 'Продажи', salesLine: 'Продажи', cost: 'Себестоимость продаж', revision: 'Пересчёт товара', cooks: false, toOrder: false };
  }
  if (industry === 'cafe') {
    return { bar: 'Меню', barToday: 'Продажи сегодня', onBar: 'в наличии', sales: 'Заказы', salesLine: 'Заказы и продажи', cost: 'Себестоимость блюд', revision: 'Пересчёт остатков', cooks: true, toOrder: true };
  }
  if (industry === 'salon') {
    return { bar: 'Товары', barToday: 'Товары сегодня', onBar: 'в наличии', sales: 'Товары', salesLine: 'Товары (отдельные продажи)', cost: 'Себестоимость товаров', revision: 'Пересчёт товара', cooks: false, toOrder: false };
  }
  return { bar: 'Бар', barToday: 'Бар сегодня', onBar: 'на баре', sales: 'Бар', salesLine: 'Бар (отдельные продажи)', cost: 'Себестоимость бара', revision: 'Ревизия бара', cooks: true, toOrder: false };
}

/** Слова на экране по отрасли: «Бар» в клубе, «Касса» в магазине — живые, по входу */
export function useTerms(): Accessor<Terms> {
  const { user } = useAuth();
  return () => termsFor((user()?.industry as Industry | undefined) ?? 'game_club');
}
