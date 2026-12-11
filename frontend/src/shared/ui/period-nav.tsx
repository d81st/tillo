import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { IconButton } from './button';

/**
 * «‹ период ›» — день или месяц стрелками. Один вид на всех экранах: стрелки и надпись одной высоты и стоят
 * рядом (на широком экране не разъезжаются по краям). onReset — вернуться к сегодняшнему дню (месяцу):
 * тогда надпись нажимается, если показан не текущий период.
 */
export function PeriodNav({
  label,
  onPrev,
  onNext,
  unit = 'day',
  nextDisabled,
  onReset,
  isCurrent,
  className,
}: {
  label: ReactNode;
  onPrev: () => void;
  onNext: () => void;
  unit?: 'day' | 'month';
  nextDisabled?: boolean;
  onReset?: () => void;
  isCurrent?: boolean;
  className?: string;
}) {
  const [prev, next, reset] = unit === 'day' ? ['Предыдущий день', 'Следующий день', 'К сегодняшнему дню'] : ['Прошлый месяц', 'Следующий месяц', 'К текущему месяцу'];
  const text = 'inline-flex min-h-[var(--tap)] min-w-[150px] items-center justify-center rounded-md px-2 text-center text-[15px] font-bold first-letter:uppercase tabular-nums';
  return (
    <div className={cn('inline-flex max-w-full items-center gap-1', className)} data-slot="period-nav">
      <IconButton icon="chevronLeft" label={prev} onClick={onPrev} />
      {onReset && !isCurrent ? (
        <button type="button" className={cn(text, 'hover:bg-surface-2')} onClick={onReset} title={reset}>
          {label}
        </button>
      ) : (
        <span className={text} aria-live="polite">
          {label}
        </span>
      )}
      <IconButton icon="chevronRight" label={next} onClick={onNext} disabled={nextDisabled} />
    </div>
  );
}
