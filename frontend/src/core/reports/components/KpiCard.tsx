import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../../shared/icons';
import { cn } from '@/lib/utils';
import { deltaPill, deltaView, kpiCard, kpiFootnote, kpiHead, kpiIcon, kpiLabel, kpiPillNarrow, kpiPillWide, kpiTone, kpiValue, type KpiTone } from './kpi.classes';

export { pctChange } from './kpi.classes';

/** Плашка «↑ 12,8%»: зелёная — рост, красная — падение. Для расходов рост — плохо (invert) */
export function DeltaPill({ pct, invert }: { pct: number | null; invert?: boolean }) {
  const v = deltaView(pct, invert);
  if (!v) return null;
  return (
    <span className={cn(deltaPill, v.tone)} aria-label={v.label}>
      {v.text}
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
  tone?: KpiTone;
  pct?: number | null;
  invert?: boolean;
  /** Строка под суммой: с чем сравниваем или пояснение */
  footnote?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn(kpiCard, tone && kpiTone[tone], className)}>
      <div className={kpiHead}>
        <span className={kpiIcon}>
          <Icon name={icon} size={16} />
        </span>
        <span className={kpiLabel}>{label}</span>
        {/* На широком экране плашка — справа от названия; на телефоне — под суммой, чтобы название не обрезалось */}
        <span className={kpiPillWide}>
          <DeltaPill pct={pct ?? null} invert={invert} />
        </span>
      </div>
      <span className={kpiValue}>{value}</span>
      {pct !== null && pct !== undefined && (
        <span className={kpiPillNarrow}>
          <DeltaPill pct={pct} invert={invert} />
        </span>
      )}
      {footnote && <span className={kpiFootnote}>{footnote}</span>}
      {children}
    </div>
  );
}
