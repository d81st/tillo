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
  { value: 'shop', label: 'Магазин', desc: 'Касса со штрихкодами с камеры телефона, склад, приход от поставщиков, в долг', icon: 'store', modules: ['bar', 'shifts', 'expenses', 'debts'] },
];

export const INDUSTRY_LABELS: Record<Industry, string> = Object.fromEntries(INDUSTRIES.map((i) => [i.value, i.label])) as Record<Industry, string>;

export function useIndustry(): Industry {
  return (useAuth().user?.industry as Industry | undefined) ?? 'game_club';
}

/** Слова на экране по отрасли: в магазине «Бар» — это «Касса», «бар сегодня» — «продажи сегодня» */
export interface Terms {
  bar: string;
  barToday: string;
  /** Куда продают: «на баре» / «в зале» */
  onBar: string;
}

export function termsFor(industry: Industry): Terms {
  if (industry === 'shop') return { bar: 'Касса', barToday: 'Продажи сегодня', onBar: 'в зале' };
  return { bar: 'Бар', barToday: 'Бар сегодня', onBar: 'на баре' };
}

export function useTerms(): Terms {
  return termsFor(useIndustry());
}
