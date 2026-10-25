import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Icon } from '@/shared/icons';
import { cn } from '@/lib/utils';

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

const cell =
  'grid h-10 place-items-center rounded-md font-mono text-[15px] font-semibold tabular-nums text-foreground hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary aria-pressed:bg-primary aria-pressed:text-white';

/**
 * Выбор времени (shadcn: Popover) вместо системного поля: всегда 24 часа — «22:30», а не «10:30 PM»,
 * какой бы язык ни стоял на телефоне. Сначала час, потом минуты (шаг 5 мин) — окно закрывается само.
 * Значение — строка «ЧЧ:ММ», как у <input type="time">.
 */
export default function TimePicker({
  value,
  onChange,
  disabled,
  ariaLabel,
  placeholder = '—:—',
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hh, mm] = value ? value.slice(0, 5).split(':') : ['', ''];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="time-picker"
          disabled={disabled}
          className={cn(
            'flex min-h-[var(--tap)] w-full items-center gap-2.5 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left text-foreground [transition:border-color_0.15s,box-shadow_0.15s] disabled:cursor-not-allowed disabled:opacity-55 [&_svg]:flex-none [&_svg]:text-muted-foreground',
            'focus-visible:border-primary focus-visible:shadow-[0_0_0_3px_var(--accent-soft)] focus-visible:outline-none data-[state=open]:border-primary data-[state=open]:shadow-[0_0_0_3px_var(--accent-soft)]',
            !value && 'text-faint',
          )}
          aria-label={ariaLabel ? `${ariaLabel}: ${value || 'не выбрано'}` : undefined}
        >
          <span className="min-w-0 flex-1 font-mono tabular-nums">{value ? `${hh}:${mm}` : placeholder}</span>
          <Icon name="clock" size={20} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(300px,calc(100vw-24px))]">
        <div className="px-1 pb-1.5 text-[11.5px] font-bold tracking-[0.04em] text-muted-foreground uppercase">Часы</div>
        <div className="grid grid-cols-6 gap-1" role="group" aria-label="Часы">
          {HOURS.map((h) => (
            <button key={h} type="button" className={cell} aria-pressed={h === hh} onClick={() => onChange(`${h}:${mm || '00'}`)}>
              {h}
            </button>
          ))}
        </div>
        <div className="mt-2.5 px-1 pb-1.5 text-[11.5px] font-bold tracking-[0.04em] text-muted-foreground uppercase">Минуты</div>
        <div className="grid grid-cols-6 gap-1" role="group" aria-label="Минуты">
          {MINUTES.map((m) => (
            <button
              key={m}
              type="button"
              className={cell}
              aria-pressed={m === mm}
              onClick={() => {
                onChange(`${hh || '00'}:${m}`);
                setOpen(false);
              }}
            >
              :{m}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
