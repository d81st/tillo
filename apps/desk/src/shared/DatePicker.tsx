import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Icon } from '@/shared/icons';
import { cn } from '@/lib/utils';
import { dateLabel, fromISO, toISO } from './date-iso';
import { datePickerTrigger, datePickerWeekday } from './ui/classes';

export { fromISO, toISO } from './date-iso';

/** «11 окт 2026» и отдельно день недели — в узком поле он прячется */
const label = (iso: string) => {
  const l = dateLabel(iso);
  return (
    <>
      {l.date}
      <span className={datePickerWeekday}>, {l.weekday}</span>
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
          className={cn(datePickerTrigger, !value && 'text-faint')}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
        >
          <span className="min-w-0 flex-1 truncate">{value ? label(value) : placeholder}</span>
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
