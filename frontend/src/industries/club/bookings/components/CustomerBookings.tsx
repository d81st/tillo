import { usePolling } from '../../../../shared/hooks';
import { formatDateTime } from '../../../../shared/format';
import { Skeleton, lineLabel, lineRow, lineStack, lineValue } from '../../../../shared/ui';
import type { Booking } from '../../../../shared/types';
import { InfoSection } from '../../../../core/customers';
import { cn } from '@/lib/utils';
import * as bookingsApi from '../bookings.api';

/** Карточка клиента, «Подробно»: сколько раз бронировал, приходил и не приходил */
export default function CustomerBookings({ detail }: { detail: { id: number } }) {
  const data = usePolling(() => bookingsApi.customerBookings<{ total: number; arrived: number; noShow: number; cancelled: number; rows: Booking[] }>(detail.id), 0, [detail.id]);
  const d = data.data;
  return (
    <InfoSection icon="calendar" title="Брони">
      {!d ? (
        <Skeleton lines={1} />
      ) : d.total === 0 ? (
        <div className="text-muted-foreground">Броней не было</div>
      ) : (
        <div className={lineStack}>
          <div {...lineRow()}><span className={lineLabel}>Бронировал</span><span className={lineValue}>{d.total} раз</span></div>
          <div {...lineRow()}><span className={lineLabel}>Пришёл</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{d.arrived}</span></div>
          <div {...lineRow()}><span className={lineLabel}>Не пришёл</span><span className={cn(lineValue, d.noShow > 0 ? 'text-money-out print:text-black' : '')}>{d.noShow}</span></div>
          <div {...lineRow()}><span className={lineLabel}>Отменено</span><span className={lineValue}>{d.cancelled}</span></div>
          {d.rows[0] && <div {...lineRow()}><span className={lineLabel}>Последняя</span><span className={lineValue}>{formatDateTime(d.rows[0].startsAt)}</span></div>}
        </div>
      )}
    </InfoSection>
  );
}
