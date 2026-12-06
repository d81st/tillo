import { useState } from 'react';
import { cn } from '@/lib/utils';
import {
  type ExplainInput,
  explainTotals,
  type TotalLineId,
  totalSlices,
} from '../lib/totalsExplain';

const SLICE_COLOR: Partial<Record<TotalLineId, string>> = {
  works: 'bg-primary',
  parts: 'bg-success',
  materials: 'bg-foreground/40',
  tqy: 'bg-primary/45',
};

/**
 * Итоги, которые можно раскрыть: полоска показывает, из чего сложилась общая
 * сумма, нажатие на полоску или строку — пояснение уже посчитанными числами.
 */
export function TotalsBreakdown({ input }: { input: ExplainInput }) {
  const lines = explainTotals(input);
  const slices = totalSlices(lines);
  const [open, setOpen] = useState<TotalLineId | null>(null);
  const toggle = (id: TotalLineId) => setOpen((current) => (current === id ? null : id));

  return (
    <div className="space-y-3 text-sm">
      {slices.length > 0 && (
        <div>
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
            {slices.map((slice) => (
              <button
                key={slice.id}
                type="button"
                aria-label={slice.label}
                aria-pressed={open === slice.id}
                onClick={() => toggle(slice.id)}
                style={{ flexGrow: slice.amount }}
                className={cn(
                  'h-full min-w-1',
                  SLICE_COLOR[slice.id],
                  open === slice.id && 'ring-2 ring-ring ring-offset-1',
                )}
              />
            ))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {slices.map((slice) => (
              <li key={slice.id}>
                <button
                  type="button"
                  onClick={() => toggle(slice.id)}
                  className="inline-flex items-center gap-1.5 hover:text-foreground"
                >
                  <span className={cn('size-2 rounded-full', SLICE_COLOR[slice.id])} />
                  {slice.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-1">
        {lines.map((line) => {
          const opened = open === line.id;
          const strong = line.id === 'grand';
          return (
            <div key={line.id}>
              <button
                type="button"
                aria-expanded={opened}
                onClick={() => toggle(line.id)}
                className={cn(
                  'flex w-full items-baseline justify-between gap-3 rounded-md px-1.5 py-1 text-left hover:bg-muted/60',
                  strong && 'border-t pt-3 text-base font-semibold',
                  opened && 'bg-muted/60',
                )}
              >
                <span className={strong ? 'text-foreground' : 'text-muted-foreground'}>
                  {line.label}
                </span>
                <span className={cn('text-right tabular-nums', strong && 'text-xl')}>
                  {line.value}
                </span>
              </button>
              {opened && (
                <p className="px-1.5 pb-2 text-xs leading-relaxed text-muted-foreground">
                  {line.detail}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {open === null && slices.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Нажмите строку или полоску — увидите, из чего сложилась сумма.
        </p>
      )}
    </div>
  );
}
