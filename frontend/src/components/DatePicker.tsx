import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Icon } from '@/shared/icons';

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
      <span className="dp-wd">, {WEEKDAYS[d.getDay()]}</span>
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
        <button type="button" className={`dp-trigger ${value ? '' : 'is-empty'}`} aria-label={ariaLabel} aria-invalid={invalid || undefined}>
          <span className="grow">{value ? label(value) : placeholder}</span>
          <Icon name="calendar" size={20} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="dp-pop">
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
