import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Icon } from '@/shared/icons';
import { cn } from '@/lib/utils';
import { timePickerCell, timePickerContent, timePickerGrid, timePickerHead, timePickerTrigger } from './ui/classes';

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

const cell = timePickerCell;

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
          className={cn(...timePickerTrigger, !value && 'text-faint')}
          aria-label={ariaLabel ? `${ariaLabel}: ${value || 'не выбрано'}` : undefined}
        >
          <span className="min-w-0 flex-1 font-mono tabular-nums">{value ? `${hh}:${mm}` : placeholder}</span>
          <Icon name="clock" size={20} />
        </button>
      </PopoverTrigger>
      <PopoverContent className={timePickerContent}>
        <div className={timePickerHead}>Часы</div>
        <div className={timePickerGrid} role="group" aria-label="Часы">
          {HOURS.map((h) => (
            <button key={h} type="button" className={cell} aria-pressed={h === hh} onClick={() => onChange(`${h}:${mm || '00'}`)}>
              {h}
            </button>
          ))}
        </div>
        <div className={cn('mt-2.5', timePickerHead)}>Минуты</div>
        <div className={timePickerGrid} role="group" aria-label="Минуты">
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
