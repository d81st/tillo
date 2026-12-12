/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { formatDate, formatDateTime, formatDuration, formatPhone, formatTime } from '../../../../shared/format';
import type { Booking } from '../../../../shared/types';
import { useAuth } from '../../../../solid/shared/auth';
import { Card } from '../../../../solid/components/ui/parts.solid';
import { Button, Sheet, kvGrid, useAction, useConfirm } from '../../../../solid/shared/ui';
import { bookingRange } from '../bookings.time';
import { BookingBadge } from './day.solid';
import * as bookingsApi from '../bookings.api';

/**
 * Бронь (как BookingDetail.tsx): время, клиент, кто записал и кто закрыл; «Клиент пришёл», «Изменить», «Отменить»,
 * «Не пришёл». Бронь живая: если её отметили в другом окне (пришёл, отменили), окно сразу показывает новое состояние
 * и кнопки, которые к нему подходят.
 */
export default function BookingDetail(props: { b: Booking; onClose: () => void; onEdit: () => void; onArrive: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const b = () => props.b;
  const manage = () => can('bookings.manage') && b().status === 'booked';
  return (
    <Sheet title={`Бронь — ${b().stationName}`} onClose={props.onClose} locked={pending()}>
      <Card class="flex flex-col gap-2.5 px-3 py-2.5">
        <div class="flex items-center justify-between gap-2">
          <b style={{ 'font-size': '18px' }}>{bookingRange(b())}</b>
          <BookingBadge b={b()} />
        </div>
        <div class="text-muted-foreground">
          {formatDate(b().startsAt)} · {b().unlimited ? `VIP: стол держится до ${formatTime(b().endsAt)}, оплата по факту` : formatDuration(b().minutes)}
          {b().stationZone ? ` · ${b().stationZone}` : ''}
        </div>
      </Card>
      <dl class={kvGrid}>
        <dt>Клиент</dt>
        <dd>{b().customerName}</dd>
        <Show when={b().customerPhone}>
          <dt>Телефон</dt>
          <dd>
            <a href={`tel:${b().customerPhone}`}>{formatPhone(b().customerPhone)}</a>
          </dd>
        </Show>
        <Show when={b().note}>
          <dt>Комментарий</dt>
          <dd>{b().note}</dd>
        </Show>
        <dt>Записал</dt>
        <dd>
          {b().createdBy ?? '—'} · {formatDateTime(b().createdAt)}
        </dd>
        <Show when={b().status !== 'booked'}>
          <dt>{b().status === 'arrived' ? 'Посадил' : b().status === 'cancelled' ? 'Отменил' : 'Отметил'}</dt>
          <dd>
            {b().closedBy ?? 'автоматически'}
            {b().closedAt ? ` · ${formatDateTime(b().closedAt)}` : ''}
          </dd>
        </Show>
        <Show when={b().cancelReason}>
          <dt>Причина</dt>
          <dd>{b().cancelReason}</dd>
        </Show>
      </dl>
      <Show when={manage()}>
        <div class="flex flex-col gap-2.5">
          <Button tone="success" icon="play" block onClick={props.onArrive}>
            Клиент пришёл
          </Button>
          <div class="grid grid-cols-2 gap-2.5">
            <Button tone="secondary" icon="edit" onClick={props.onEdit}>
              Изменить
            </Button>
            <Button
              tone="ghost"
              icon="close"
              onClick={async () => {
                const c = await confirm({
                  title: 'Отменить бронь?',
                  message: `${b().customerName}, ${bookingRange(b())}. Отмена останется в истории клиента.`,
                  confirmText: 'Отменить бронь',
                  danger: true,
                  reason: { label: 'Причина *', required: true, placeholder: 'Клиент перенёс / передумал' },
                });
                if (!c.ok) return;
                const r = await run(() => bookingsApi.cancelBooking(b().id, { reason: c.reason }), { success: 'Бронь отменена' });
                if (r) props.onChanged();
              }}
            >
              Отменить
            </Button>
          </div>
          <Show when={b().waiting}>
            <Button
              tone="danger"
              block
              onClick={async () => {
                const c = await confirm({ title: 'Клиент не пришёл?', message: 'Стол освободится, неявка запишется в историю клиента.', confirmText: 'Не пришёл', danger: true });
                if (!c.ok) return;
                const r = await run(() => bookingsApi.markNoShow(b().id), { success: 'Отмечено: не пришёл' });
                if (r) props.onChanged();
              }}
            >
              Не пришёл
            </Button>
          </Show>
        </div>
      </Show>
    </Sheet>
  );
}
