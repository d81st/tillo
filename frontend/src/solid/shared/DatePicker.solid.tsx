/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover.solid';
import { Calendar } from '../components/ui/calendar.solid';
import { dateLabel, fromISO, toISO } from '../../shared/date-iso';
import { datePickerTrigger, datePickerWeekday } from '../../shared/ui/classes';
import { Icon } from './icons.solid';

/**
 * Выбор даты (как shared/DatePicker.tsx): кнопка-поле и календарь во всплывающем окне — одинаково на телефоне
 * и компьютере, по-русски, неделя с понедельника. Значение — строка «ГГГГ-ММ-ДД», как у <input type="date">.
 * Esc и выбор дня закрывают окно, фокус возвращается на поле.
 */
export default function DatePicker(props: {
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  ariaLabel?: string;
  invalid?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        data-slot="date-picker"
        // Как у Radix: состояние окна на поле — подсветка рамки, пока календарь открыт
        data-state={open() ? 'open' : 'closed'}
        class={cn(datePickerTrigger, !props.value && 'text-faint')}
        aria-label={props.ariaLabel}
        aria-invalid={props.invalid || undefined}
      >
        <span class="min-w-0 flex-1 truncate">
          <Show when={props.value} fallback={props.placeholder ?? 'Выберите дату'}>
            {dateLabel(props.value).date}
            <span class={datePickerWeekday}>, {dateLabel(props.value).weekday}</span>
          </Show>
        </span>
        <Icon name="calendar" size={20} />
      </PopoverTrigger>
      <PopoverContent onOpenAutoFocus={(e: Event) => e.preventDefault()}>
        <Calendar
          selected={props.value ? fromISO(props.value) : undefined}
          defaultMonth={props.value ? fromISO(props.value) : props.min ? fromISO(props.min) : undefined}
          min={props.min ? fromISO(props.min) : undefined}
          max={props.max ? fromISO(props.max) : undefined}
          onSelect={(d) => {
            if (toISO(d) !== props.value) props.onChange(toISO(d));
            setOpen(false);
          }}
          autofocus
        />
      </PopoverContent>
    </Popover>
  );
}
