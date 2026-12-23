import { createSignal, For, Show, untrack } from 'solid-js';
import { createStore } from 'solid-js/store';
import { cn } from '@/lib/utils';
import { formatDateTime, formatUZS, itemQtyLabel, kgText, methodLabel, parseKg } from '../../../shared/format';
import type { ReturnInfo } from '../../catalog/catalog.types';
import { createDebounced, createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Alert, Input } from '../../../solid/components/ui/parts.solid';
import { Badge, EmptyState, ErrorState, Field, NumberStepper, SearchBox, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction } from '../../../solid/shared/ui';
import { useAuth } from '../../../solid/shared/auth';
import { rpc } from '@/shared/rpc';

const REASONS = ['Передумал', 'Брак', 'Не подошёл', 'Просрочен'];

type Pick = { qty: string; restock: boolean };
type Item = ReturnInfo['items'][number];

/**
 * Возврат товара покупателем (как ReturnSheet.tsx): найти чек (номер или товар), отметить, что и сколько вернули,
 * на полку или в брак, и как отдать деньги. Деньги — из кассы текущей смены. Чек — живой: возврат по нему на другой
 * кассе сразу уменьшает, сколько ещё можно вернуть.
 */
export default function ReturnSheet(props: { saleId?: number; readOnly?: boolean; onClose: () => void; onDone: () => void }) {
  const initialId = untrack(() => props.saleId);
  const [saleId, setSaleId] = createSignal<number | null>(initialId ?? null);
  const { can } = useAuth();
  // Право оформить или смотреть отчёты — с чеком; кассиру без них — только к кому идти
  return (
    <Show when={can('sales.refund') || can('reports.view')} fallback={<Sheet title="Возврат товара" onClose={props.onClose} footer={<SheetActions onCancel={props.onClose} cancelText="Закрыть" />}><WhoReturns /></Sheet>}>
    <Show when={saleId()} keyed fallback={<FindSale onClose={props.onClose} onPick={setSaleId} />}>
      {(id) => <ReturnForm saleId={id} readOnly={props.readOnly} onBack={initialId ? undefined : () => setSaleId(null)} onClose={props.onClose} onDone={props.onDone} />}
    </Show>
    </Show>
  );
}

const WhoReturns = () => (
  <Alert variant="info">
    <Icon name="alert" size={20} />
    <span>Возврат оформляет администратор или кассир с правом «Возврат товара». Право даёт владелец: «Сотрудники» → «Права».</span>
  </Alert>
);

function FindSale(props: { onClose: () => void; onPick: (id: number) => void }) {
  const [q, setQ] = createSignal('');
  const debounced = createDebounced(() => q().trim());
  const list = createLiveQuery({ source: debounced, fetch: (s) => rpc.sales.returnable({ q: s }), topics: ['sales'] });
  return (
    <Sheet title="Возврат товара" onClose={props.onClose}>
      <div class="text-[14px] text-muted-foreground">Найдите чек: номер с чека (например 125) или название товара. Показаны оплаченные чеки за 30 дней.</div>
      <SearchBox ref={(el) => queueMicrotask(() => el.focus())} value={q()} placeholder="Номер чека или товар" onInput={(e) => setQ(e.currentTarget.value)} />
      <Show when={list.error()}>
        <ErrorState message={list.error()} onRetry={list.refresh} />
      </Show>
      <Show when={list.data() || !list.loading()} fallback={<Skeleton lines={4} />}>
        <Show when={(list.data() ?? []).length > 0} fallback={<EmptyState icon="receipt" title="Чеков не найдено" text="Проверьте номер или поищите по названию товара." />}>
          <div class={cardList}>
            <For each={list.data() ?? []}>
              {(s) => (
                <button type="button" {...cardItem({ button: true })} onClick={() => props.onPick(s.id)}>
                  <div class={itemMain}>
                    <div class={itemTitle}>
                      Чек #{s.id} · {s.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}
                    </div>
                    <div class={itemSub}>
                      {formatDateTime(s.createdAt)} · {s.createdBy}
                    </div>
                  </div>
                  <div class={itemSide}>
                    <b class="tabular-nums">{formatUZS(s.total)}</b>
                    <Show when={s.returned > 0} fallback={<Show when={s.paymentMethod}>{<Badge>{methodLabel(s.paymentMethod!)}</Badge>}</Show>}>
                      <Badge tone="warning">возврат {formatUZS(s.returned)}</Badge>
                    </Show>
                  </div>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </Sheet>
  );
}

function ReturnForm(props: { saleId: number; readOnly?: boolean; onBack?: () => void; onClose: () => void; onDone: () => void }) {
  const info = createLiveQuery({ fetch: () => rpc.sales.returnInfo({ id: props.saleId }), topics: ['sales'] });
  const { run, pending } = useAction();
  const [picks, setPicks] = createStore<Record<number, Pick>>({});
  const [method, setMethod] = createSignal<'cash' | 'card' | null>(null);
  const [reason, setReason] = createSignal('');
  const d = info.data;
  const m = () => method() ?? (d()?.paymentMethod === 'card' ? 'card' : 'cash');

  // Сколько выбрали: штуки или граммы (на вес — килограммы в поле)
  const qtyOf = (it: Item) => {
    const v = picks[it.id]?.qty ?? '';
    return it.qtyUnit === 1000 ? (parseKg(v) ?? 0) : Number(v) || 0;
  };
  const amountOf = (it: Item) => {
    const q = qtyOf(it);
    const left = it.qty - it.returnedQty;
    if (q <= 0) return 0;
    return Math.round((it.amount * (it.returnedQty + Math.min(q, left))) / it.qty) - it.refunded;
  };
  const chosen = () => (d()?.items ?? []).filter((it) => qtyOf(it) > 0);
  const over = () => chosen().find((it) => qtyOf(it) > it.qty - it.returnedQty);
  const goods = () => chosen().reduce((s, it) => s + amountOf(it), 0);
  /** Обслуживание кафе — в той же доле, что и блюда (как на сервере) */
  const service = () => {
    const e = d()?.extra;
    const all = (d()?.items ?? []).reduce((s, it) => s + it.amount, 0);
    if (!e || all <= 0 || goods() <= 0) return 0;
    const refunded = d()!.items.reduce((s, it) => s + it.refunded, 0);
    return Math.max(0, Math.round((e.amount * (refunded + goods())) / all) - e.refunded);
  };
  /** На руки — не больше, чем клиент за чек заплатил: списанный долг деньгами не возвращают */
  const total = () => Math.min(d()?.refundable ?? 0, goods() + service());
  const set = (id: number, p: Partial<Pick>) => setPicks(id, (x) => ({ qty: x?.qty ?? '', restock: x?.restock ?? true, ...p }));
  const ready = () => !!d() && !d()!.blocker && chosen().length > 0 && !over() && reason().trim().length >= 2;
  const qtyText = (w: boolean, q: number) => (w ? `${kgText(q)} кг` : `${q} шт`);

  async function submit() {
    if (!d() || !ready()) return;
    const t = total();
    const how = m();
    const r = await run(
      () => rpc.sales.createReturn({ id: props.saleId, items: chosen().map((it) => ({ saleItemId: it.id, qty: qtyOf(it), restock: it.shelf && (picks[it.id]?.restock ?? true) })), method: how, reason: reason().trim() }),
      { success: t > 0 ? `Возврат ${formatUZS(t)} — ${how === 'cash' ? 'отдайте наличные из кассы' : 'верните на карту покупателя'}` : 'Товар принят. Деньги не выдавайте: долг по этому чеку был списан' },
    );
    if (r) props.onDone();
  }

  return (
    <Sheet
      title={`Возврат · чек #${props.saleId}`}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <Show
          when={!props.readOnly}
          fallback={<SheetActions onCancel={props.onBack ?? props.onClose} cancelText={props.onBack ? 'Другой чек' : 'Закрыть'} />}
        >
          <SheetActions
            onCancel={props.onBack ?? props.onClose}
            cancelText={props.onBack ? 'Другой чек' : 'Отмена'}
            primaryText={total() > 0 ? `Вернуть ${formatUZS(total())}` : 'Вернуть'}
            tone="danger"
            onPrimary={submit}
            loading={pending()}
            disabled={!ready()}
          />
        </Show>
      }
    >
      <Show when={info.error()}>
        <ErrorState message={info.error()} onRetry={info.refresh} />
      </Show>
      <Show when={d()} fallback={<Skeleton lines={5} />}>
        {(dd) => (
          <>
            <div class="text-[14px] text-muted-foreground">
              {formatDateTime(dd().createdAt)} · чек на {formatUZS(dd().total)}
              {dd().paymentMethod ? ` · ${methodLabel(dd().paymentMethod!)}` : ''}
            </div>
            <Show when={props.readOnly}>
              <WhoReturns />
            </Show>
            <Show when={dd().blocker && !props.readOnly}>
              <Alert variant="warning">
                <Icon name="alert" size={20} />
                <span>{dd().blocker}</span>
              </Alert>
            </Show>
            <div class="flex flex-col gap-2">
              <For each={dd().items}>
                {(it) => {
                  const left = () => it.qty - it.returnedQty;
                  const w = it.qtyUnit === 1000;
                  const p = () => picks[it.id];
                  const q = () => qtyOf(it);
                  return (
                    <div class={cn('flex flex-col gap-2 rounded-md border p-2.5', q() > 0 ? 'border-primary' : 'border-border', left() <= 0 && 'opacity-60')}>
                      <div class="flex items-baseline justify-between gap-2">
                        <b class="min-w-0 flex-1 truncate">{it.name}</b>
                        <span class="shrink-0 text-[13px] text-muted-foreground tabular-nums">
                          куплено {qtyText(w, it.qty)} · {formatUZS(it.amount)}
                        </span>
                      </div>
                      <Show
                        when={!props.readOnly}
                        fallback={<div class="text-[13px] text-muted-foreground">{it.returnedQty > 0 ? `вернули ${qtyText(w, it.returnedQty)} · ${formatUZS(it.refunded)}` : 'не возвращали'}</div>}
                      >
                        <Show when={left() > 0} fallback={<div class="text-[13px] text-muted-foreground">уже возвращено полностью</div>}>
                          <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                            <Show
                              when={w}
                              fallback={<NumberStepper value={p()?.qty ?? ''} onChange={(qty) => set(it.id, { qty })} min={0} max={left()} suffix="шт" label={`${it.name}: вернуть`} />}
                            >
                              <Input
                                type="text"
                                inputmode="decimal"
                                value={p()?.qty ?? ''}
                                placeholder={`вернуть, кг (до ${kgText(left())})`}
                                onInput={(e) => {
                                  const v = e.currentTarget.value.replace(/[^\d.,]/g, '');
                                  if (e.currentTarget.value !== v) e.currentTarget.value = v;
                                  set(it.id, { qty: v });
                                }}
                                aria-label={`${it.name}: вернуть, кг`}
                              />
                            </Show>
                            <b class="min-w-[88px] text-right tabular-nums">{q() > 0 ? formatUZS(amountOf(it)) : ''}</b>
                          </div>
                          <Show when={it.returnedQty > 0}>
                            <div class="text-[12.5px] text-muted-foreground">уже вернули {qtyText(w, it.returnedQty)}</div>
                          </Show>
                          <Show when={q() > left()}>
                            <div class="text-[13px] text-money-out">Больше, чем можно вернуть: {qtyText(w, left())}</div>
                          </Show>
                          <Show when={q() > 0 && it.shelf}>
                            <Switch
                              checked={p()?.restock ?? true}
                              onChange={(restock) => set(it.id, { restock })}
                              label="Вернуть на полку"
                              description={(p()?.restock ?? true) ? 'Товар снова в продаже' : 'Брак — товар списывается'}
                            />
                          </Show>
                        </Show>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
            <Show when={dd().extra && !dd().blocker}>
              <div class="flex items-baseline justify-between gap-2 rounded-md border border-border p-2.5 text-[14px]">
                <span class="min-w-0 flex-1">
                  {dd().extra!.title}
                  <span class="block text-[13px] text-muted-foreground">в чеке {formatUZS(dd().extra!.amount)} — возвращается вместе с блюдами, в той же доле</span>
                </span>
                <b class="tabular-nums">{service() > 0 ? formatUZS(service()) : ''}</b>
              </div>
            </Show>
            <Show when={!dd().blocker && !props.readOnly}>
              <Field label="Как отдать деньги">
                <Segmented
                  block
                  value={m()}
                  onChange={setMethod}
                  options={[
                    { value: 'cash', label: 'Наличными из кассы' },
                    { value: 'card', label: 'На карту' },
                  ]}
                />
              </Field>
              <Field label="Причина *">
                <Input type="text" value={reason()} maxLength={200} placeholder="Почему вернули" onInput={(e) => setReason(e.currentTarget.value)} />
                <div class="mt-1.5 flex flex-wrap gap-1.5">
                  <For each={REASONS}>
                    {(r) => (
                      <button type="button" onClick={() => setReason(r)} class={cn('min-h-9 rounded-full border border-border px-3 text-[13px]', reason() === r && 'border-primary text-primary')}>
                        {r}
                      </button>
                    )}
                  </For>
                </div>
              </Field>
            </Show>
            <Show when={dd().returns.length > 0}>
              <div class="text-[13px] text-muted-foreground">
                <b class="text-foreground">Уже возвращали:</b>
                <For each={dd().returns}>
                  {(r) => (
                    <div>
                      {formatDateTime(r.createdAt)} · {formatUZS(r.total)} {r.method === 'cash' ? 'наличными' : 'на карту'} · {r.reason}
                      {r.by ? ` · ${r.by}` : ''}
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </>
        )}
      </Show>
    </Sheet>
  );
}
