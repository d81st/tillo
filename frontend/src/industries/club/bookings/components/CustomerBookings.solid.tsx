/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime } from '../../../../shared/format';
import type { Booking } from '../../../../shared/types';
import { InfoSection } from '../../../../core/customers/components/InfoSection.solid';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Skeleton, lineLabel, lineRow, lineStack, lineValue } from '../../../../solid/shared/ui';
import * as bookingsApi from '../bookings.api';

type Stats = { total: number; arrived: number; noShow: number; cancelled: number; rows: Booking[] };

/** Карточка клиента, «Подробно»: сколько раз бронировал, приходил и не приходил (живое — тема bookings) */
export default function CustomerBookings(props: { detail: { id: number } }) {
  const data = createLiveQuery({ source: () => props.detail.id, fetch: (id) => bookingsApi.customerBookings<Stats>(id), topics: ['bookings'] });
  return (
    <InfoSection icon="calendar" title="Брони">
      <Show when={data.data()} fallback={<Skeleton lines={1} />}>
        {(d) => (
          <Show when={d().total > 0} fallback={<div class="text-muted-foreground">Броней не было</div>}>
            <div class={lineStack}>
              <div {...lineRow()}>
                <span class={lineLabel}>Бронировал</span>
                <span class={lineValue}>{d().total} раз</span>
              </div>
              <div {...lineRow()}>
                <span class={lineLabel}>Пришёл</span>
                <span class={cn(lineValue, 'text-money-in print:text-black')}>{d().arrived}</span>
              </div>
              <div {...lineRow()}>
                <span class={lineLabel}>Не пришёл</span>
                <span class={cn(lineValue, d().noShow > 0 ? 'text-money-out print:text-black' : '')}>{d().noShow}</span>
              </div>
              <div {...lineRow()}>
                <span class={lineLabel}>Отменено</span>
                <span class={lineValue}>{d().cancelled}</span>
              </div>
              <Show when={d().rows[0]}>
                <div {...lineRow()}>
                  <span class={lineLabel}>Последняя</span>
                  <span class={lineValue}>{formatDateTime(d().rows[0].startsAt)}</span>
                </div>
              </Show>
            </div>
          </Show>
        )}
      </Show>
    </InfoSection>
  );
}
