import { Icon } from '../../../../shared/icons';
import { Badge, lineLabel, lineRow, lineStack, lineValue } from '../../../../shared/ui';
import { cn } from '@/lib/utils';
import { Card, CardTitle } from '@/components/ui/card';
import type { BookingStats } from '../bookings.types';

/** Отчёт: брони за период — пришли, не пришли, отменены */
export default function BookingsReportCard({ r }: { r: { bookings: BookingStats } }) {
  const b = r.bookings;
  return (
    <Card>
      <CardTitle><Icon name="calendar" size={20} /> Брони <Badge tone="info">{b.total}</Badge></CardTitle>
      <div className={lineStack}>
        <div {...lineRow()}><span className={lineLabel}>Пришли</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{b.arrived}</span></div>
        <div {...lineRow()}><span className={lineLabel}>Не пришли</span><span className={cn(lineValue, 'text-money-out print:text-black')}>{b.noShow}</span></div>
        <div {...lineRow()}><span className={lineLabel}>Отменены</span><span className={lineValue}>{b.cancelled}</span></div>
        {b.booked > 0 && <div {...lineRow()}><span className={lineLabel}>Ещё ждут</span><span className={lineValue}>{b.booked}</span></div>}
      </div>
    </Card>
  );
}
