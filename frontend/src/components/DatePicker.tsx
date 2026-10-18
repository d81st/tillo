import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Icon } from '@/shared/icons';
import { cn } from '@/lib/utils';

/** «2026-10-17» ↔ локальная дата без сдвига часового пояса */
export const fromISO = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const toISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
/** «11 окт 2026» и отдельно день недели — в узком поле он прячется */
const label = (iso: string) => {
  const d = fromISO(iso);
  return (
    <>
      {`${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`}
      <span className="text-muted-foreground @max-[176px]:hidden">, {WEEKDAYS[d.getDay()]}</span>
    </>
  );
};

/**
 * Выбор даты (shadcn: Popover + Calendar) вместо системного поля: одинаково на телефоне и компьютере,
 * по-русски, неделя с понедельника. Значение — строка «ГГГГ-ММ-ДД», как у <input type="date">.
 */
export default function DatePicker({
  value,
  onChange,
  min,
  max,
  placeholder = 'Выберите дату',
  ariaLabel,
  invalid,
}: {
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  ariaLabel?: string;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const disabled = [...(min ? [{ before: fromISO(min) }] : []), ...(max ? [{ after: fromISO(max) }] : [])];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="date-picker"
          className={cn(
            '@container flex min-h-[var(--tap)] w-full items-center gap-2.5 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left text-foreground [transition:border-color_0.15s,box-shadow_0.15s] [&_.grow]:truncate [&_svg]:flex-none [&_svg]:text-muted-foreground',
            'focus-visible:border-primary focus-visible:shadow-[0_0_0_3px_var(--accent-soft)] focus-visible:outline-none aria-invalid:border-money-out data-[state=open]:border-primary data-[state=open]:shadow-[0_0_0_3px_var(--accent-soft)] data-[state=open]:outline-none',
            !value && 'text-faint',
          )}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
        >
          <span className="grow">{value ? label(value) : placeholder}</span>
          <Icon name="calendar" size={20} />
        </button>
      </PopoverTrigger>
      <PopoverContent>
        <Calendar
          mode="single"
          selected={value ? fromISO(value) : undefined}
          defaultMonth={value ? fromISO(value) : min ? fromISO(min) : undefined}
          disabled={disabled}
          onSelect={(d) => {
            if (!d) return;
            onChange(toISO(d));
            setOpen(false);
          }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}
