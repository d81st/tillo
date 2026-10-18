import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Progress из shadcn: полоса заполнения 0–100. Без Radix — та же разметка и роль progressbar.
 * indicatorClassName — цвет полосы (по умолчанию зелёный).
 */
export function Progress({ value, className, indicatorClassName, ...props }: React.HTMLAttributes<HTMLDivElement> & { value: number; indicatorClassName?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
      data-slot="progress"
      className={cn('h-1.5 overflow-hidden rounded-full bg-surface-3', className)}
      {...props}
    >
      <div data-slot="progress-indicator" className={cn('h-full rounded-full bg-money-in', indicatorClassName)} style={{ width: `${v}%` }} />
    </div>
  );
}
