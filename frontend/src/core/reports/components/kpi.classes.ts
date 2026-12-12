/** Классы карточки показателя — общие для KpiCard.tsx (React) и KpiCard.solid.tsx */

export const kpiCard =
  'relative flex min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border border-border bg-card px-4 pt-3.5 pb-3 print:break-inside-avoid print:border-[#ccc] max-[601px]:px-3 max-[601px]:pt-3';
export const kpiTone = { in: '[--kpi-c:var(--in)]', out: '[--kpi-c:var(--out)]', card: '[--kpi-c:var(--card)]', debt: '[--kpi-c:var(--debt)]' } as const;
export type KpiTone = keyof typeof kpiTone;
export const kpiHead = 'flex min-w-0 items-center gap-2';
export const kpiIcon = 'grid size-8 shrink-0 place-items-center rounded-md bg-surface-2 text-(--kpi-c,var(--muted-foreground)) max-[601px]:size-7';
export const kpiLabel = 'line-clamp-2 min-w-0 flex-1 text-[13px] leading-tight font-semibold text-muted-foreground';
export const kpiPillWide = 'max-[601px]:hidden';
export const kpiPillNarrow = 'min-[602px]:hidden';
export const kpiValue =
  'font-mono text-[24px] leading-[1.15] font-bold tracking-[-0.02em] text-(--kpi-c,var(--foreground)) tabular-nums [word-break:break-word] max-[481px]:text-[19px] print:text-black!';
export const kpiFootnote = 'text-[12.5px] leading-[1.3] text-muted-foreground';
export const deltaPill = 'inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[12px] font-bold tabular-nums';
export const deltaTone = { zero: 'bg-surface-2 text-muted-foreground', good: 'bg-[var(--in-soft)] text-money-in', bad: 'bg-[var(--out-soft)] text-money-out' } as const;

/** Изменение в процентах; null — сравнивать не с чем (в прошлом периоде был ноль) */
export function pctChange(cur: number, was: number | null | undefined): number | null {
  if (was === null || was === undefined || was === 0) return null;
  return Math.round(((cur - was) / Math.abs(was)) * 1000) / 10;
}

/** Плашка изменения: тон, подпись для чтения с экрана и текст «↑ 12,8%»; null — плашки нет */
export function deltaView(pct: number | null | undefined, invert?: boolean) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  const good = invert ? pct <= 0 : pct >= 0;
  return {
    tone: deltaTone[pct === 0 ? 'zero' : good ? 'good' : 'bad'],
    label: `${pct >= 0 ? 'рост' : 'падение'} ${Math.abs(pct)}%`,
    text: `${pct > 0 ? '↑' : pct < 0 ? '↓' : '='} ${Math.abs(pct).toLocaleString('ru-RU')}%`,
  };
}
