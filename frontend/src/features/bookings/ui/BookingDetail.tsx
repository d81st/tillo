import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatDate, formatDateTime, formatDuration, formatPhone, formatTime } from '../../../shared/format';
import { Button, Sheet, kvGrid, useAction, useConfirm } from '../../../shared/ui/index';
import type { Booking } from '../../../shared/types';
import { Card } from '@/components/ui/card';
import { BookingBadge, bookingRange } from './day';

export default function BookingDetail({
  b,
  onClose,
  onEdit,
  onArrive,
  onChanged,
}: {
  b: Booking;
  onClose: () => void;
  onEdit: () => void;
  onArrive: () => void;
  onChanged: () => void;
}) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const manage = can('bookings.manage') && b.status === 'booked';
  return (
    <Sheet title={`Бронь — ${b.stationName}`} onClose={onClose} locked={pending}>
      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <b style={{ fontSize: 18 }}>{bookingRange(b)}</b>
          <BookingBadge b={b} />
        </div>
        <div className="text-muted-foreground">
          {formatDate(b.startsAt)} · {b.unlimited ? `VIP: стол держится до ${formatTime(b.endsAt)}, оплата по факту` : formatDuration(b.minutes)}
          {b.stationZone ? ` · ${b.stationZone}` : ''}
        </div>
      </Card>
      <dl className={kvGrid}>
        <dt>Клиент</dt>
        <dd>{b.customerName}</dd>
        {b.customerPhone && (
          <>
            <dt>Телефон</dt>
            <dd>
              <a href={`tel:${b.customerPhone}`}>{formatPhone(b.customerPhone)}</a>
            </dd>
          </>
        )}
        {b.note && (
          <>
            <dt>Комментарий</dt>
            <dd>{b.note}</dd>
          </>
        )}
        <dt>Записал</dt>
        <dd>
          {b.createdBy ?? '—'} · {formatDateTime(b.createdAt)}
        </dd>
        {b.status !== 'booked' && (
          <>
            <dt>{b.status === 'arrived' ? 'Посадил' : b.status === 'cancelled' ? 'Отменил' : 'Отметил'}</dt>
            <dd>
              {b.closedBy ?? 'автоматически'}
              {b.closedAt ? ` · ${formatDateTime(b.closedAt)}` : ''}
            </dd>
          </>
        )}
        {b.cancelReason && (
          <>
            <dt>Причина</dt>
            <dd>{b.cancelReason}</dd>
          </>
        )}
      </dl>
      {manage && (
        <div className="flex flex-col gap-2.5">
          <Button tone="success" icon="play" block onClick={onArrive}>
            Клиент пришёл
          </Button>
          <div className="grid grid-cols-2 gap-2.5">
            <Button tone="secondary" icon="edit" onClick={onEdit}>
              Изменить
            </Button>
            <Button
              tone="ghost"
              icon="close"
              onClick={async () => {
                const c = await confirm({
                  title: 'Отменить бронь?',
                  message: `${b.customerName}, ${bookingRange(b)}. Отмена останется в истории клиента.`,
                  confirmText: 'Отменить бронь',
                  danger: true,
                  reason: { label: 'Причина *', required: true, placeholder: 'Клиент перенёс / передумал' },
                });
                if (!c.ok) return;
                const r = await run(() => api(`/api/bookings/${b.id}/cancel`, { method: 'POST', body: { reason: c.reason } }), { success: 'Бронь отменена' });
                if (r) onChanged();
              }}
            >
              Отменить
            </Button>
          </div>
          {b.waiting && (
            <Button
              tone="danger"
              block
              onClick={async () => {
                const c = await confirm({
                  title: 'Клиент не пришёл?',
                  message: 'Стол освободится, неявка запишется в историю клиента.',
                  confirmText: 'Не пришёл',
                  danger: true,
                });
                if (!c.ok) return;
                const r = await run(() => api(`/api/bookings/${b.id}/no-show`, { method: 'POST' }), { success: 'Отмечено: не пришёл' });
                if (r) onChanged();
              }}
            >
              Не пришёл
            </Button>
          )}
        </div>
      )}
    </Sheet>
  );
}
