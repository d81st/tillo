import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../../shared/icons';
import { cn } from '@/lib/utils';

/** Изменение в процентах; null — сравнивать не с чем (в прошлом периоде был ноль) */
export function pctChange(cur: number, was: number | null | undefined): number | null {
  if (was === null || was === undefined || was === 0) return null;
  return Math.round(((cur - was) / Math.abs(was)) * 1000) / 10;
}

/** Плашка «↑ 12,8%»: зелёная — рост, красная — падение. Для расходов рост — плохо (invert) */
export function DeltaPill({ pct, invert }: { pct: number | null; invert?: boolean }) {
  if (pct === null || !Number.isFinite(pct)) return null;
  const good = invert ? pct <= 0 : pct >= 0;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[12px] font-bold tabular-nums',
        pct === 0 ? 'bg-surface-2 text-muted-foreground' : good ? 'bg-[var(--in-soft)] text-money-in' : 'bg-[var(--out-soft)] text-money-out',
      )}
      aria-label={`${pct >= 0 ? 'рост' : 'падение'} ${Math.abs(pct)}%`}
    >
      {pct > 0 ? '↑' : pct < 0 ? '↓' : '='} {Math.abs(pct).toLocaleString('ru-RU')}%
    </span>
  );
}

/**
 * Карточка показателя: значок и название, крупная сумма, плашка изменения
 * и строка «вчера: 1,2 млн» — сразу видно, лучше или хуже, чем в прошлый раз.
 */
export function KpiCard({
  icon,
  label,
  value,
  tone,
  pct,
  invert,
  footnote,
  children,
  className,
}: {
  icon: IconName;
  label: string;
  value: ReactNode;
  tone?: 'in' | 'out' | 'card' | 'debt';
  pct?: number | null;
  invert?: boolean;
  /** Строка под суммой: с чем сравниваем или пояснение */
  footnote?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'relative flex min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border border-border bg-card px-4 pt-3.5 pb-3 print:break-inside-avoid print:border-[#ccc] max-[601px]:px-3 max-[601px]:pt-3',
        tone && { in: '[--kpi-c:var(--in)]', out: '[--kpi-c:var(--out)]', card: '[--kpi-c:var(--card)]', debt: '[--kpi-c:var(--debt)]' }[tone],
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-surface-2 text-(--kpi-c,var(--muted-foreground)) max-[601px]:size-7">
          <Icon name={icon} size={16} />
        </span>
        <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-tight font-semibold text-muted-foreground">{label}</span>
        {/* На широком экране плашка — справа от названия; на телефоне — под суммой, чтобы название не обрезалось */}
        <span className="max-[601px]:hidden">
          <DeltaPill pct={pct ?? null} invert={invert} />
        </span>
      </div>
      <span className="font-mono text-[24px] leading-[1.15] font-bold tracking-[-0.02em] text-(--kpi-c,var(--foreground)) tabular-nums [word-break:break-word] max-[481px]:text-[19px] print:text-black!">
        {value}
      </span>
      {pct !== null && pct !== undefined && (
        <span className="min-[602px]:hidden">
          <DeltaPill pct={pct} invert={invert} />
        </span>
      )}
      {footnote && <span className="text-[12.5px] leading-[1.3] text-muted-foreground">{footnote}</span>}
      {children}
    </div>
  );
}
