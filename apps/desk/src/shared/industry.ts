import { INDUSTRY_LIST, SPHERE_LIST, SPHERE_LABELS, sphereOf, type Sphere } from '@catalog';
import { useAuth } from './auth';
import type { Industry, ModuleKey } from './types';
import type { IconName } from './icons';
import { termsFor, type Terms } from './industry.terms';

export { termsFor, type Terms };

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

export function useTerms(): Terms {
  return termsFor(useIndustry());
}
