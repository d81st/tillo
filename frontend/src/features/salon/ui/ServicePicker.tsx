import { formatDuration, formatUZS } from '../../../shared/format';
import type { SalonService } from '../../../shared/types';
import { cn } from '@/lib/utils';

/**
 * Выбор услуг одним нажатием: плитки по категориям, выбранные подсвечены.
 * Повторное нажатие убирает услугу. Внизу — итог: сумма и сколько займёт.
 */
export default function ServicePicker({ services, value, onChange }: { services: SalonService[]; value: number[]; onChange: (ids: number[]) => void }) {
  const active = services.filter((s) => s.isActive || value.includes(s.id));
  const cats = [...new Set(active.map((s) => s.category || ''))];
  const chosen = active.filter((s) => value.includes(s.id));
  const total = chosen.reduce((sum, s) => sum + s.price, 0);
  const minutes = chosen.reduce((sum, s) => sum + s.durationMin, 0);
  if (!active.length) {
    return <div className="text-[14px] text-muted-foreground">Услуг пока нет — добавьте их в «Настройки → Услуги».</div>;
  }
  return (
    <div className="flex flex-col gap-2">
      {cats.map((c) => (
        <div key={c} className="flex flex-col gap-1.5">
          {cats.length > 1 && <div className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{c || 'Без категории'}</div>}
          <div className="grid grid-cols-2 gap-2 min-[560px]:grid-cols-3">
            {active
              .filter((s) => (s.category || '') === c)
              .map((s) => {
                const on = value.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onChange(on ? value.filter((x) => x !== s.id) : [...value, s.id])}
                    className={cn(
                      'flex min-h-[64px] min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-card p-2.5 text-left [transition:border-color_0.15s,background-color_0.2s]',
                      on && 'border-primary bg-[var(--accent-soft)]',
                    )}
                  >
                    <span className="leading-[1.25] font-semibold [overflow-wrap:anywhere]">{s.name}</span>
                    <span className="mt-auto flex items-baseline justify-between gap-1 text-[13px]">
                      <b className="font-mono tabular-nums">{formatUZS(s.price)}</b>
                      <span className="text-muted-foreground">{formatDuration(s.durationMin)}</span>
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
      ))}
      {chosen.length > 0 && (
        <div className="text-[14px] text-muted-foreground">
          Выбрано: <b className="text-foreground">{formatUZS(total)}</b> · {formatDuration(minutes)}
        </div>
      )}
    </div>
  );
}
