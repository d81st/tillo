/** @jsxImportSource solid-js */
import { createMemo, For } from 'solid-js';
import { cn } from '@/lib/utils';
import { todayISO } from '../../../../shared/format';
import { fromISO, toISO } from '../../../../shared/date-iso';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Calendar } from '../../../../solid/components/ui/calendar.solid';
import { BOOKING_TOPICS } from '../bookings.time';
import * as bookingsApi from '../bookings.api';

interface MonthResp {
  month: string;
  days: Array<{ date: string; booked: number; done: number }>;
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * Мини-календарь месяца (как MiniCalendar.tsx): точки под днём — брони (синие — ждём, серые — прошли).
 * Месяц листается стрелками или PageUp/PageDown; стрелки клавиатуры ходят по дням; Enter открывает день.
 * Живые данные: бронь, записанная или отменённая где угодно, сразу меняет точки — без опроса раз в минуту.
 */
export default function MiniCalendar(props: { value: string; onChange: (date: string) => void; month: string; onMonth: (m: string) => void }) {
  const data = createLiveQuery({ source: () => props.month, fetch: (m) => bookingsApi.monthCounts<MonthResp>(m), topics: BOOKING_TOPICS, key: 'date' });
  const counts = createMemo(() => {
    const d = data.data();
    return new Map((d && d.month === props.month ? d.days : []).map((x) => [x.date, { booked: x.booked, done: x.done }]));
  });
  const today = fromISO(todayISO());
  return (
    <Calendar
      // Клетки во всю ширину, точки под числом, прошедшие дни приглушены
      gridClass="table-fixed"
      dayButtonClass="h-[42px] w-full [.is-past:not([data-selected])_&]:text-faint"
      required
      selected={fromISO(props.value)}
      onSelect={(d) => props.onChange(toISO(d))}
      month={fromISO(`${props.month}-01`)}
      onMonthChange={(d) => props.onMonth(monthKey(d))}
      showOutsideDays={false}
      dayClass={(d) => d < today && 'is-past'}
      dayLabel={(d) => {
        const c = counts().get(toISO(d));
        const n = (c?.booked ?? 0) + (c?.done ?? 0);
        return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'long' })}${n ? `, броней: ${n}` : ''}`;
      }}
      renderDay={(d) => {
        const c = () => counts().get(toISO(d));
        const booked = () => c()?.booked ?? 0;
        const n = () => Math.min(3, booked() + (c()?.done ?? 0));
        return (
          <>
            <span>{d.getDate()}</span>
            <span class="flex h-[5px] gap-[3px]" aria-hidden="true">
              <For each={Array.from({ length: n() }, (_, k) => k)}>
                {(k) => <i class={cn('size-[5px] rounded-full', k < booked() ? 'bg-primary' : 'bg-faint', '[[data-selected]_&]:bg-[rgba(255,255,255,0.85)]')} />}
              </For>
            </span>
          </>
        );
      }}
    />
  );
}
