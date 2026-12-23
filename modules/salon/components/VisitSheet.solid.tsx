import { createEffect, createSignal, For, on, Show, type JSX } from 'solid-js';
import { ApiError } from '@/shared/api';
import { formatDuration, formatPhone, formatTime, formatUZS, methodLabel } from '@/shared/format';
import AddItemsSheet from '@/core/bar/components/AddItemsSheet.solid';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { NativeSelect } from '@/solid/components/ui/parts.solid';
import { Badge, Button, Field, Menu, Sheet, SheetActions, TotalDue, lineLabel, lineRow, lineStack, lineValue, useAction, useConfirm, useToast, type MenuItem } from '@/solid/shared/ui';
import { OPEN_STATUSES, VISIT_STATUS } from '../salon.status';
import type { SalonMaster, SalonService, Visit } from '../salon.types';
import ClientHistory from './ClientHistory.solid';
import ServicePicker from './ServicePicker.solid';
import VisitPaymentSheet from './VisitPaymentSheet.solid';
import { rpc } from '@/shared/rpc';

/**
 * Визит: кто, к кому, какие услуги и товары; действия по шагам — начать, закончить, оплатить (как VisitSheet.tsx).
 * Живые данные (тема salon): мастер с телефона отметил «закончил» или администратор перенёс визит — открытое окно
 * показывает это сразу, и кнопка внизу меняется вслед за шагом.
 */
export default function VisitSheet(props: { visit: Visit; masters: SalonMaster[]; services: SalonService[]; onClose: () => void; onChanged: () => void }) {
  const { user, can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const q = createLiveQuery({ fetch: () => rpc.salon.visits.get({ id: props.visit.id }), topics: ['salon'], key: 'id' });
  q.setData(props.visit);
  const v = () => q.data() ?? props.visit;
  const [paying, setPaying] = createSignal(false);
  const [addGoods, setAddGoods] = createSignal(false);
  const manage = () => can('visits.manage');
  const mine = () => v().masterId === user()?.id;
  const open = () => OPEN_STATUSES.includes(v().status);
  const canEdit = () => open() && (manage() || mine());
  // Клиент из общей очереди «к любому мастеру» — мастер может взять его себе
  const canTake = () => v().status === 'waiting' && v().masterId === null && can('visits.own');
  const canPay = () => (v().status === 'in_service' || v().status === 'finished') && can('visits.pay') && (manage() || mine());
  const serviceIds = () => v().items.flatMap((i) => (i.serviceId ? Array.from({ length: i.qty }, () => i.serviceId!) : []));
  const [startMaster, setStartMaster] = createSignal<string>(String(props.visit.masterId ?? ''));
  // Мастера сменили на другом устройстве — выбор следует за визитом
  createEffect(on(() => v().masterId, (id) => setStartMaster(String(id ?? '')), { defer: true }));

  /** Действие с визитом; force — повтор после «Всё равно» (перенос к мастеру вне его графика) */
  const call = async (action: (id: number, force?: true) => Promise<Visit>, success?: string, force?: true): Promise<Visit | undefined> => {
    let outside = '';
    const r = await run(() => action(v().id, force), {
      success,
      // Перенос к мастеру, у которого в это время выходной, — только после подтверждения
      onError: (e) => (e instanceof ApiError && e.code === 'OUTSIDE_SCHEDULE' ? ((outside = e.message), true) : false),
    });
    if (r) {
      q.setData(r);
      props.onChanged();
      return r;
    }
    if (outside) {
      const c = await confirm({ title: 'Вне графика мастера', message: outside, confirmText: 'Всё равно' });
      if (c.ok) return call(action, success, true);
    }
    return undefined;
  };

  const menu = (): MenuItem[] => {
    const items: MenuItem[] = [];
    if (canEdit() && v().status === 'booked') items.push({ label: 'Не пришёл', icon: 'close', onClick: () => void call((id) => rpc.salon.visits.cancel({ id, noShow: true }), 'Отмечено: не пришёл') });
    if (v().status === 'done' && can('visits.void'))
      items.push({
        label: 'Отменить оплату',
        icon: 'undo',
        danger: true,
        onClick: async () => {
          const c = await confirm({
            title: 'Отменить оплату визита?',
            message: 'Деньги вернутся клиенту, визит снова будет ждать оплаты: примите её как надо или отмените визит.',
            confirmText: 'Отменить оплату',
            danger: true,
            reason: { label: 'Причина', required: true },
          });
          if (!c.ok) return;
          const r = await run(() => rpc.salon.visits.unpay({ id: v().id, reason: c.reason ?? '' }));
          if (!r) return;
          const { refunded, ...visit } = r;
          q.setData(visit);
          props.onChanged();
          const back = [refunded.cash ? `${formatUZS(refunded.cash)} наличными` : '', refunded.card ? `${formatUZS(refunded.card)} на карту` : ''].filter(Boolean).join(' и ');
          toast.success(`Оплата отменена, визит ждёт оплаты.${back ? ` Верните клиенту ${back}` : ''}`);
        },
      });
    if (canEdit())
      items.push({
        label: 'Отменить',
        icon: 'trash',
        danger: true,
        onClick: async () => {
          const started = v().status === 'in_service' || v().status === 'finished';
          const c = await confirm({
            title: 'Отменить визит?',
            message: started ? 'Клиент уже был у мастера — укажите причину.' : 'Запись будет отменена.',
            confirmText: 'Отменить визит',
            danger: true,
            reason: started ? { label: 'Причина', required: true } : undefined,
          });
          if (c.ok) await call((id) => rpc.salon.visits.cancel({ id, reason: c.reason ?? '' }), 'Визит отменён');
        },
      });
    return items;
  };

  const footer = (): JSX.Element => {
    const s = v().status;
    if ((canEdit() || canTake()) && (s === 'booked' || s === 'waiting'))
      return (
        <SheetActions
          onCancel={props.onClose}
          cancelText="Закрыть"
          primaryText={canTake() && !manage() ? 'Взять себе' : 'Начать'}
          primaryIcon="play"
          tone="success"
          loading={pending()}
          disabled={manage() && !startMaster()}
          onPrimary={() => void call((id) => rpc.salon.visits.start(manage() ? { id, masterId: Number(startMaster()) } : { id }), 'Клиент у мастера')}
        />
      );
    if (s === 'in_service' && canEdit() && !canPay())
      return <SheetActions onCancel={props.onClose} cancelText="Закрыть" primaryText="Закончил" primaryIcon="check" tone="success" loading={pending()} disabled={!v().items.length} onPrimary={() => void call((id) => rpc.salon.visits.finish({ id }), 'Клиент идёт на оплату')} />;
    if (canPay())
      return (
        <SheetActions
          onCancel={props.onClose}
          cancelText="Закрыть"
          primaryText={`Оплата · ${formatUZS(v().servicesAmount + v().productsAmount)}`}
          primaryIcon="cash"
          tone="success"
          disabled={!v().items.length}
          onPrimary={() => setPaying(true)}
        />
      );
    return <SheetActions onCancel={props.onClose} cancelText="Закрыть" />;
  };

  const when = () => {
    const x = v();
    return x.status === 'in_service' && x.startedAt
      ? `у мастера с ${formatTime(x.startedAt)}`
      : x.status === 'finished' && x.finishedAt
        ? `закончил в ${formatTime(x.finishedAt)}`
        : x.startsAt
          ? `${formatTime(x.startsAt)}–${formatTime(x.endsAt)}`
          : x.queuedAt
            ? `в очереди с ${formatTime(x.queuedAt)}`
            : '';
  };
  return (
    <>
      <Sheet
        title={
          <>
            <span class="truncate">{v().customerName ?? 'Клиент'}</span>
            <Badge tone={VISIT_STATUS[v().status].tone}>{VISIT_STATUS[v().status].label}</Badge>
            <Show when={menu().length > 0}>
              <span style={{ 'margin-left': 'auto' }}>
                <Menu items={menu()} label="Действия с визитом" />
              </span>
            </Show>
          </>
        }
        onClose={props.onClose}
        locked={pending()}
        wide
        footer={footer()}
      >
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-muted-foreground">
          <span>
            Мастер: <b class="text-foreground">{v().masterName ?? 'любой свободный'}</b>
          </span>
          <Show when={when()}>
            <span>{when()}</span>
          </Show>
          <Show when={v().customerPhone}>
            <a href={`tel:${v().customerPhone}`} class="text-primary">
              {formatPhone(v().customerPhone!)}
            </a>
          </Show>
          <Show when={v().durationMin > 0}>
            <span>{formatDuration(v().durationMin)}</span>
          </Show>
          <Show when={v().source === 'telegram'}>
            <Badge tone="info" icon="send">
              записался в Telegram
            </Badge>
          </Show>
          <Show when={v().clientConfirmed}>
            <Badge tone="success" icon="check">
              подтвердил «Приду»
            </Badge>
          </Show>
        </div>
        <Show when={v().note}>
          <div class="text-[14px]">«{v().note}»</div>
        </Show>
        <Show when={v().customerId} fallback={<div class="text-[13px] text-muted-foreground">Краску и фото можно записать, когда у визита указан клиент из базы.</div>}>
          {(cid) => <ClientHistory customerId={cid()} visitId={v().id} />}
        </Show>

        {/* Администратор выбирает мастера при старте (или передаёт клиента другому) */}
        <Show when={manage() && canEdit() && v().status !== 'in_service' && v().status !== 'finished'}>
          <Field label="Мастер" hint={startMaster() ? undefined : 'Выберите мастера, который берёт клиента, — и нажмите «Начать»'}>
            <NativeSelect
              value={startMaster()}
              onChange={async (e) => {
                const value = e.currentTarget.value;
                setStartMaster(value);
                if (v().status === 'booked' && value) {
                  const r = await call((id, force) => rpc.salon.visits.update({ id, masterId: Number(value), force }), 'Мастер изменён');
                  // Не перенесли (отказались или ошибка) — возвращаем прежнего мастера в списке
                  if (!r) setStartMaster(String(v().masterId ?? ''));
                }
              }}
            >
              <Show when={v().status === 'waiting'}>
                <option value="">Любой свободный</option>
              </Show>
              <For each={props.masters}>
                {(m) => (
                  <option value={m.id}>
                    {m.name}
                    {m.busyVisitId ? ' — сейчас с клиентом' : ''}
                  </option>
                )}
              </For>
            </NativeSelect>
          </Field>
        </Show>

        <Show
          when={canEdit()}
          fallback={
            <div class={lineStack}>
              <For each={v().items}>
                {(i) => (
                  <div {...lineRow('sub')}>
                    <span class={lineLabel}>{i.qty > 1 ? `${i.name} × ${i.qty}` : i.name}</span>
                    <span class={lineValue}>{formatUZS(i.price * i.qty)}</span>
                  </div>
                )}
              </For>
            </div>
          }
        >
          <Field label="Услуги" hint="Нажмите на услугу, чтобы добавить или убрать — сохраняется сразу">
            <ServicePicker services={props.services} value={serviceIds()} onChange={(ids) => void call((id, force) => rpc.salon.visits.update({ id, serviceIds: ids, force }))} />
          </Field>
        </Show>

        <Show when={v().productsAmount > 0 || (canEdit() && hasModule('bar'))}>
          <div class="flex items-center justify-between gap-2">
            <span>
              Товары: <b class="tabular-nums">{formatUZS(v().productsAmount)}</b>
            </span>
            <Show when={canEdit() && hasModule('bar')}>
              <Button tone="secondary" size="sm" icon="plus" onClick={() => setAddGoods(true)}>
                Добавить товар
              </Button>
            </Show>
          </div>
        </Show>

        <Show
          when={v().status === 'done'}
          fallback={
            <Show when={open()}>
              <TotalDue label="Сейчас к оплате" value={formatUZS(v().servicesAmount + v().productsAmount)} />
            </Show>
          }
        >
          <div class={lineStack}>
            <Show when={v().discountAmount > 0}>
              <div {...lineRow()}>
                <span class={lineLabel}>Скидка</span>
                <span class={lineValue}>−{formatUZS(v().discountAmount)}</span>
              </div>
            </Show>
            <div {...lineRow('total')}>
              <span class={lineLabel}>Оплачено · {methodLabel(v().paymentMethod)}</span>
              <span class={lineValue}>{formatUZS(v().totalDue ?? 0)}</span>
            </div>
            <Show when={manage() || mine()}>
              <div {...lineRow('sub')}>
                <span class={lineLabel}>Мастеру</span>
                <span class={lineValue}>{formatUZS(v().commissionAmount)}</span>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={v().cancelReason}>
          <div class="text-[14px] text-muted-foreground">Причина: {v().cancelReason}</div>
        </Show>
      </Sheet>
      <Show when={paying()}>
        <VisitPaymentSheet
          visit={{ ...v(), items: [...v().items] }}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            props.onChanged();
            props.onClose();
          }}
        />
      </Show>
      <Show when={addGoods()}>
        <AddItemsSheet
          visitId={v().id}
          stationName={v().customerName ?? 'клиент'}
          onClose={() => setAddGoods(false)}
          onDone={async () => {
            setAddGoods(false);
            const fresh = await rpc.salon.visits.get({ id: v().id }).catch(() => null);
            if (fresh) q.setData(fresh);
            props.onChanged();
          }}
        />
      </Show>
    </>
  );
}
