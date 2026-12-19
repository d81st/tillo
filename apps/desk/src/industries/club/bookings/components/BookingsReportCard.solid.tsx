/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../../solid/components/ui/parts.solid';
import { Badge, lineLabel, lineRow, lineStack, lineValue } from '../../../../solid/shared/ui';
import type { BookingStats } from '../bookings.types';

/** Отчёт: брони за период — пришли, не пришли, отменены */
export default function BookingsReportCard(props: { r: { bookings: BookingStats } }) {
  const b = () => props.r.bookings;
  return (
    <Card>
      <CardTitle>
        <Icon name="calendar" size={20} /> Брони <Badge tone="info">{b().total}</Badge>
      </CardTitle>
      <div class={lineStack}>
        <div {...lineRow()}>
          <span class={lineLabel}>Пришли</span>
          <span class={cn(lineValue, 'text-money-in print:text-black')}>{b().arrived}</span>
        </div>
        <div {...lineRow()}>
          <span class={lineLabel}>Не пришли</span>
          <span class={cn(lineValue, 'text-money-out print:text-black')}>{b().noShow}</span>
        </div>
        <div {...lineRow()}>
          <span class={lineLabel}>Отменены</span>
          <span class={lineValue}>{b().cancelled}</span>
        </div>
        <Show when={b().booked > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>Ещё ждут</span>
            <span class={lineValue}>{b().booked}</span>
          </div>
        </Show>
      </div>
    </Card>
  );
}
