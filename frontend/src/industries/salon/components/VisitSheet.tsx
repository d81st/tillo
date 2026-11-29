import { useState } from 'react';
import { ApiError } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatDuration, formatPhone, formatTime, formatUZS, methodLabel } from '../../../shared/format';
import { Badge, Button, Field, Menu, Sheet, SheetActions, TotalDue, lineLabel, lineRow, lineStack, lineValue, useAction, useConfirm, type MenuItem } from '../../../shared/ui';
import type { SalonMaster, SalonService, Visit } from '../salon.types';
import { AddItemsSheet } from '../../../core/bar';
import ClientHistory from './ClientHistory';
import ServicePicker from './ServicePicker';
import VisitPaymentSheet from './VisitPaymentSheet';
import { NativeSelect } from '@/components/ui/native-select';
import * as salonApi from '../salon.api';

export const VISIT_STATUS: Record<Visit['status'], { label: string; tone: 'info' | 'success' | 'warning' | 'danger' | 'accent' | undefined }> = {
  booked: { label: 'записан', tone: 'info' },
  waiting: { label: 'в очереди', tone: 'warning' },
  in_service: { label: 'у мастера', tone: 'accent' },
  finished: { label: 'к оплате', tone: 'warning' },
  done: { label: 'оплачен', tone: 'success' },
  cancelled: { label: 'отменён', tone: undefined },
  no_show: { label: 'не пришёл', tone: 'danger' },
};

const OPEN: Visit['status'][] = ['booked', 'waiting', 'in_service', 'finished'];

/** Визит: кто, к кому, какие услуги и товары; действия по шагам — начать, закончить, оплатить */
export default function VisitSheet({
  visit: initial,
  masters,
  services,
  onClose,
  onChanged,
}: {
  visit: Visit;
  masters: SalonMaster[];
  services: SalonService[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { user, can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [v, setV] = useState<Visit>(initial);
  const [paying, setPaying] = useState(false);
  const [addGoods, setAddGoods] = useState(false);
  const manage = can('visits.manage');
  const mine = v.masterId === user?.id;
  const open = OPEN.includes(v.status);
  const canEdit = open && (manage || mine);
  // Клиент из общей очереди «к любому мастеру» — мастер может взять его себе
  const canTake = v.status === 'waiting' && v.masterId === null && can('visits.own');
  const canPay = (v.status === 'in_service' || v.status === 'finished') && can('visits.pay') && (manage || mine);
  const serviceIds = v.items.flatMap((i) => (i.serviceId ? Array.from({ length: i.qty }, () => i.serviceId!) : []));
  const [startMaster, setStartMaster] = useState<string>(String(v.masterId ?? ''));

  const call = async (path: string, body: Record<string, unknown>, success?: string): Promise<Visit | undefined> => {
    let outside = '';
    const r = await run(() => salonApi.visitRequest<Visit>(v.id, path, body), {
      success,
      // Перенос к мастеру, у которого в это время выходной, — только после подтверждения
      onError: (e) => (e instanceof ApiError && e.code === 'OUTSIDE_SCHEDULE' ? ((outside = e.message), true) : false),
    });
    if (r) {
      setV(r);
      onChanged();
      return r;
    }
    if (outside) {
      const c = await confirm({ title: 'Вне графика мастера', message: outside, confirmText: 'Всё равно' });
      if (c.ok) return call(path, { ...body, force: true }, success);
    }
    return undefined;
  };

  const menu: MenuItem[] = [];
  if (canEdit && v.status === 'booked') {
    menu.push({ label: 'Не пришёл', icon: 'close', onClick: () => call('/cancel', { noShow: true }, 'Отмечено: не пришёл') });
  }
  if (canEdit) {
    menu.push({
      label: 'Отменить',
      icon: 'trash',
      danger: true,
      onClick: async () => {
        const started = v.status === 'in_service' || v.status === 'finished';
        const c = await confirm({
          title: 'Отменить визит?',
          message: started ? 'Клиент уже был у мастера — укажите причину.' : 'Запись будет отменена.',
          confirmText: 'Отменить визит',
          danger: true,
          reason: started ? { label: 'Причина', required: true } : undefined,
        });
        if (c.ok) await call('/cancel', { reason: c.reason ?? '' }, 'Визит отменён');
      },
    });
  }

  let footer = <SheetActions onCancel={onClose} cancelText="Закрыть" />;
  if ((canEdit || canTake) && (v.status === 'booked' || v.status === 'waiting')) {
    footer = (
      <SheetActions
        onCancel={onClose}
        cancelText="Закрыть"
        primaryText={canTake && !manage ? 'Взять себе' : 'Начать'}
        primaryIcon="play"
        tone="success"
        loading={pending}
        disabled={manage && !startMaster}
        onPrimary={() => call('/start', manage ? { masterId: Number(startMaster) } : {}, 'Клиент у мастера')}
      />
    );
  } else if (v.status === 'in_service' && canEdit && !canPay) {
    footer = <SheetActions onCancel={onClose} cancelText="Закрыть" primaryText="Закончил" primaryIcon="check" tone="success" loading={pending} disabled={!v.items.length} onPrimary={() => call('/finish', {}, 'Клиент идёт на оплату')} />;
  } else if (canPay) {
    footer = (
      <SheetActions
        onCancel={onClose}
        cancelText="Закрыть"
        primaryText={`Оплата · ${formatUZS(v.servicesAmount + v.productsAmount)}`}
        primaryIcon="cash"
        tone="success"
        disabled={!v.items.length}
        onPrimary={() => setPaying(true)}
      />
    );
  }

  const when =
    v.status === 'in_service' && v.startedAt
      ? `у мастера с ${formatTime(v.startedAt)}`
      : v.status === 'finished' && v.finishedAt
        ? `закончил в ${formatTime(v.finishedAt)}`
        : v.startsAt
          ? `${formatTime(v.startsAt)}–${formatTime(v.endsAt)}`
          : v.queuedAt
            ? `в очереди с ${formatTime(v.queuedAt)}`
            : '';
  return (
    <>
      <Sheet
        title={
          <>
            <span className="truncate">{v.customerName ?? 'Клиент'}</span>
            <Badge tone={VISIT_STATUS[v.status].tone}>{VISIT_STATUS[v.status].label}</Badge>
            {menu.length > 0 && (
              <span style={{ marginLeft: 'auto' }}>
                <Menu items={menu} label="Действия с визитом" />
              </span>
            )}
          </>
        }
        onClose={onClose}
        locked={pending}
        wide
        footer={footer}
      >
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-muted-foreground">
          <span>Мастер: <b className="text-foreground">{v.masterName ?? 'любой свободный'}</b></span>
          {when && <span>{when}</span>}
          {v.customerPhone && <a href={`tel:${v.customerPhone}`} className="text-primary">{formatPhone(v.customerPhone)}</a>}
          {v.durationMin > 0 && <span>{formatDuration(v.durationMin)}</span>}
          {v.source === 'telegram' && <Badge tone="info" icon="send">записался в Telegram</Badge>}
          {v.clientConfirmed && <Badge tone="success" icon="check">подтвердил «Приду»</Badge>}
        </div>
        {v.note && <div className="text-[14px]">«{v.note}»</div>}
        {v.customerId ? (
          <ClientHistory customerId={v.customerId} visitId={v.id} />
        ) : (
          <div className="text-[13px] text-muted-foreground">Краску и фото можно записать, когда у визита указан клиент из базы.</div>
        )}

        {/* Администратор выбирает мастера при старте (или передаёт клиента другому) */}
        {manage && canEdit && v.status !== 'in_service' && v.status !== 'finished' && (
          <Field label="Мастер">
            <NativeSelect
              value={startMaster}
              onChange={async (e) => {
                setStartMaster(e.target.value);
                if (v.status === 'booked' && e.target.value) {
                  const r = await call('', { masterId: Number(e.target.value) }, 'Мастер изменён');
                  // Не перенесли (отказались или ошибка) — возвращаем прежнего мастера в списке
                  if (!r) setStartMaster(String(v.masterId ?? ''));
                }
              }}
            >
              {v.status === 'waiting' && <option value="">Любой свободный</option>}
              {masters.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.busyVisitId ? ' — сейчас с клиентом' : ''}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}

        {canEdit ? (
          <Field label="Услуги" hint="Нажмите на услугу, чтобы добавить или убрать — сохраняется сразу">
            <ServicePicker services={services} value={serviceIds} onChange={(ids) => call('', { serviceIds: ids })} />
          </Field>
        ) : (
          <div className={lineStack}>
            {v.items.map((i) => (
              <div {...lineRow('sub')} key={i.id}>
                <span className={lineLabel}>{i.qty > 1 ? `${i.name} × ${i.qty}` : i.name}</span>
                <span className={lineValue}>{formatUZS(i.price * i.qty)}</span>
              </div>
            ))}
          </div>
        )}

        {(v.productsAmount > 0 || (canEdit && hasModule('bar'))) && (
          <div className="flex items-center justify-between gap-2">
            <span>
              Товары: <b className="tabular-nums">{formatUZS(v.productsAmount)}</b>
            </span>
            {canEdit && hasModule('bar') && (
              <Button tone="secondary" size="sm" icon="plus" onClick={() => setAddGoods(true)}>
                Добавить товар
              </Button>
            )}
          </div>
        )}

        {v.status === 'done' ? (
          <div className={lineStack}>
            {v.discountAmount > 0 && (
              <div {...lineRow()}>
                <span className={lineLabel}>Скидка</span>
                <span className={lineValue}>−{formatUZS(v.discountAmount)}</span>
              </div>
            )}
            <div {...lineRow('total')}>
              <span className={lineLabel}>Оплачено · {methodLabel(v.paymentMethod)}</span>
              <span className={lineValue}>{formatUZS(v.totalDue ?? 0)}</span>
            </div>
            {(manage || mine) && (
              <div {...lineRow('sub')}>
                <span className={lineLabel}>Мастеру</span>
                <span className={lineValue}>{formatUZS(v.commissionAmount)}</span>
              </div>
            )}
          </div>
        ) : (
          open && <TotalDue label="Сейчас к оплате" value={formatUZS(v.servicesAmount + v.productsAmount)} />
        )}
        {v.cancelReason && <div className="text-[14px] text-muted-foreground">Причина: {v.cancelReason}</div>}
      </Sheet>
      {paying && (
        <VisitPaymentSheet
          visit={v}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            onChanged();
            onClose();
          }}
        />
      )}
      {addGoods && (
        <AddItemsSheet
          visitId={v.id}
          stationName={v.customerName ?? 'клиент'}
          onClose={() => setAddGoods(false)}
          onDone={async () => {
            setAddGoods(false);
            const fresh = await salonApi.getVisit<Visit>(v.id).catch(() => null);
            if (fresh) setV(fresh);
            onChanged();
          }}
        />
      )}
    </>
  );
}
