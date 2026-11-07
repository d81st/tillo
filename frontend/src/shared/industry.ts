import { useAuth } from './auth';
import type { Industry, ModuleKey } from './types';
import type { IconName } from './icons';

/**
 * Отрасли: название, стартовые модули и подписи на экране.
 * База и коды одни для всех — меняются только слова («стол», «мастер») и набор включённых модулей.
 */
export const INDUSTRIES: Array<{ value: Industry; label: string; desc: string; icon: IconName; modules: ModuleKey[] }> = [
  { value: 'game_club', label: 'Игровой клуб', desc: 'Приставки и ПК по времени, бар, брони', icon: 'gamepad', modules: ['stations', 'bar', 'shifts', 'expenses'] },
  { value: 'billiard', label: 'Бильярд', desc: 'Столы по времени, бар, брони', icon: 'billiard', modules: ['stations', 'bar', 'shifts', 'expenses'] },
  { value: 'salon', label: 'Салон / парикмахерская', desc: 'Мастера, услуги, запись и живая очередь, товары', icon: 'scissors', modules: ['salon', 'bar', 'shifts', 'expenses'] },
  { value: 'cafe', label: 'Кафе / ресторан', desc: 'Столы, заказы официантов с телефона, экран кухни, счёт через кассу', icon: 'cup', modules: ['cafe', 'bar', 'shifts', 'expenses', 'debts'] },
  { value: 'hotel', label: 'Гостиница', desc: 'Номера, заезд и выезд, оплата ночей в общую кассу', icon: 'moon', modules: ['hotel', 'shifts', 'expenses'] },
  { value: 'shop', label: 'Магазин', desc: 'Касса, склад и интернет-заказы из того же каталога', icon: 'store', modules: ['bar', 'shop', 'shifts', 'expenses', 'debts'] },
];

export const INDUSTRY_LABELS: Record<Industry, string> = Object.fromEntries(INDUSTRIES.map((i) => [i.value, i.label])) as Record<Industry, string>;

export function useIndustry(): Industry {
  return (useAuth().user?.industry as Industry | undefined) ?? 'game_club';
}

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

export function useTerms(): Terms {
  return termsFor(useIndustry());
}
