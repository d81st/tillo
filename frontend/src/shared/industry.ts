import { INDUSTRY_LIST, SPHERE_LIST, SPHERE_LABELS, sphereOf, type Sphere } from '@catalog';
import { useAuth } from './auth';
import type { Industry, ModuleKey } from './types';
import type { IconName } from './icons';

/**
 * Отрасли: название, стартовые модули и подписи на экране.
 * Список живёт в catalog/directions.ts. Здесь только приведение значка к типу иконок.
 */
export const INDUSTRIES: Array<{ value: Industry; sphere: Sphere; label: string; desc: string; icon: IconName; modules: ModuleKey[] }> = INDUSTRY_LIST.map((i) => ({
  value: i.value,
  sphere: i.sphere,
  label: i.label,
  desc: i.desc,
  icon: i.icon as IconName,
  modules: [...i.modules],
}));

export const INDUSTRY_LABELS: Record<Industry, string> = Object.fromEntries(INDUSTRIES.map((i) => [i.value, i.label])) as Record<Industry, string>;

/** Сферы, в которых уже есть отрасли, — с их отраслями: выбор вида бизнеса и подписи у администратора системы */
export const SPHERES = SPHERE_LIST.map((s) => ({ ...s, industries: INDUSTRIES.filter((i) => i.sphere === s.key) })).filter((s) => s.industries.length > 0);

/** «Развлечения» для отрасли «Игровой клуб» */
export const sphereLabel = (industry: string | null | undefined): string => SPHERE_LABELS[sphereOf(industry ?? 'game_club')];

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
