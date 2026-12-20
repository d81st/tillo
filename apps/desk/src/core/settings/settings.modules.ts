import { DIRECTIONS, dependentsOf, MODULE_LABELS, MODULE_REQUIRES, needsOwnBusiness, withRequirements } from '../../shared/modules';
import type { ConfirmFn } from '../../shared/ui/feedback.types';
import type { ModuleKey } from '../../shared/types';

/**
 * Выбор модулей — общее для React (первый вход) и Solid (Настройки → Модули): какие плитки показать и что
 * включается и выключается вместе. Разметка — в ModulesPicker.tsx и ModulesPicker.solid.tsx.
 */

export type Direction = (typeof DIRECTIONS)[number];

export const moduleNames = (mods: ModuleKey[]) => mods.map((m) => `«${MODULE_LABELS[m]}»`).join(', ');

/** Модули, без которых этот не работает */
export const requirementsOf = (k: ModuleKey) => (MODULE_REQUIRES[k] ?? []) as ModuleKey[];

/**
 * Плитки: направления этой отрасли (и включённые раньше) — переключатели; направления, которые бывают только отдельным
 * бизнесом, — подсказкой; инструменты — все, кроме тех, кому нужна недоступная здесь отрасль (доставка без магазина)
 */
export function pickerGroups(value: ModuleKey[], industry: string) {
  const directions = DIRECTIONS.filter((m) => m.kind === 'direction' && (!needsOwnBusiness(industry, m.key) || value.includes(m.key)));
  const others = DIRECTIONS.filter((m) => m.kind === 'direction' && needsOwnBusiness(industry, m.key) && !value.includes(m.key)).map((m) => m.key as ModuleKey);
  const tools = DIRECTIONS.filter(
    (m) => m.kind === 'tool' && (value.includes(m.key) || (m.requires as readonly string[]).every((r) => !needsOwnBusiness(industry, r) || value.includes(r as ModuleKey))),
  );
  return { directions, others, tools };
}

/**
 * Переключить модуль: включили — включаются и нужные ему (бронь → точки, бот → долги); выключаете нужный другим —
 * спрашиваем и выключаем вместе с зависимыми. null — передумали.
 */
export async function toggleModule(value: ModuleKey[], k: ModuleKey, on: boolean, confirm: ConfirmFn): Promise<ModuleKey[] | null> {
  if (on) return withRequirements(value, k);
  const deps = dependentsOf(value, k);
  if (deps.length) {
    const c = await confirm({
      title: `Выключить «${MODULE_LABELS[k]}»?`,
      message: `Вместе с ним выключится ${moduleNames(deps)} — без модуля «${MODULE_LABELS[k]}» ${deps.length > 1 ? 'они не работают' : 'он не работает'}.`,
      confirmText: 'Выключить',
      danger: true,
    });
    if (!c.ok) return null;
  }
  return value.filter((x) => x !== k && !deps.includes(x));
}

export const pickerGrid = 'grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-2.5 max-[421px]:grid-cols-[minmax(0,1fr)]';
export const tileClass = (on: boolean) =>
  `flex min-w-0 items-start gap-3 rounded-[var(--radius-sm)] border px-[14px] py-3 transition-[border-color,background] duration-200 ease-[ease] [&_[data-slot=switch-row]]:min-h-9 [&_[data-slot=switch-row]]:p-0 ${
    on ? 'border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[var(--accent-soft)]' : 'border-border bg-surface-2'
  }`;
export const tileIconClass = (on: boolean) => `grid size-9 flex-none place-items-center rounded-[10px] ${on ? 'bg-primary text-white' : 'bg-surface-3 text-muted-foreground'}`;
