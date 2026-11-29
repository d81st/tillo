import { useMemo } from 'react';
import type { DayButtonProps } from 'react-day-picker';
import { Calendar, calendarClassNames } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { usePolling } from '../../../../shared/hooks';
import { todayISO } from '../../../../shared/format';
import { fromISO, toISO } from '../../../../shared/DatePicker';
import * as bookingsApi from '../bookings.api';

interface MonthResp {
  month: string;
  days: Array<{ date: string; booked: number; done: number }>;
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * Мини-календарь месяца на календаре shadcn: точки под днём — брони (синие — ждём, серые — прошли).
 * Месяц листается стрелками или PageUp/PageDown; стрелки клавиатуры ходят по дням; Enter открывает день.
 */
export default function MiniCalendar({
  value,
  onChange,
  month,
  onMonth,
  rev = 0,
}: {
  value: string;
  onChange: (date: string) => void;
  month: string;
  onMonth: (m: string) => void;
  /** Меняется после правки броней — перечитать точки */
  rev?: number;
}) {
  const data = usePolling(() => bookingsApi.monthCounts<MonthResp>(month), 60000, [month, rev]);
  const counts = useMemo(() => new Map((data.data?.month === month ? data.data.days : []).map((d) => [d.date, d])), [data.data, month]);

  // Кнопка дня с точками броней; пересоздаётся, только когда пришли новые цифры
  const DayButton = useMemo(
    () =>
      function DayWithDots({ day, modifiers, className, children, ...props }: DayButtonProps) {
        void modifiers;
        const c = counts.get(toISO(day.date));
        const booked = c?.booked ?? 0;
        const n = Math.min(3, booked + (c?.done ?? 0));
        return (
          <button type="button" className={className} {...props}>
            <span>{children}</span>
            <span className="flex h-[5px] gap-[3px]" aria-hidden>
              {Array.from({ length: n }, (_, k) => (
                <i key={k} className={cn('size-[5px] rounded-full', k < booked ? 'bg-primary' : 'bg-faint', '[[data-selected]_&]:bg-[rgba(255,255,255,0.85)]')} />
              ))}
            </span>
          </button>
        );
      },
    [counts],
  );

  const today = fromISO(todayISO());
  return (
    <Calendar
      // Клетки во всю ширину, точки под числом, прошедшие дни приглушены
      classNames={{
        month_grid: cn(calendarClassNames.month_grid, 'table-fixed'),
        day_button: cn(calendarClassNames.day_button, 'h-[42px] w-full [.is-past:not([data-selected])_&]:text-faint'),
      }}
      mode="single"
      required
      selected={fromISO(value)}
      onSelect={(d) => d && onChange(toISO(d))}
      month={fromISO(`${month}-01`)}
      onMonthChange={(d) => onMonth(monthKey(d))}
      showOutsideDays={false}
      modifiers={{ past: { before: today } }}
      modifiersClassNames={{ past: 'is-past' }}
      labels={{
        labelDayButton: (date) => {
          const c = counts.get(toISO(date));
          const n = (c?.booked ?? 0) + (c?.done ?? 0);
          return `${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'long' })}${n ? `, броней: ${n}` : ''}`;
        },
      }}
      components={{ DayButton }}
    />
  );
}
