import { createSignal, For, Show } from 'solid-js';
import { formatDate, formatUZS } from '@/shared/format';
import { useAuth } from '@/shared/auth';
import { createLiveQuery } from '@/shared/hooks';
import { Input } from '@/components/ui/parts';
import { Badge, Busy, EmptyState, ErrorState, Field, Menu, SearchBox, Segmented, Sheet, SheetActions, Skeleton, TotalDue, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '@/shared/ui';
import { rpc } from '@/shared/rpc';
import type { PrepaidState, SalonGiftSold, SalonPass } from '../salon.types';

const TONE = { active: 'success', used: 'neutral', expired: 'warning', cancelled: 'danger' } as const;
const WORD: Record<PrepaidState, string> = { active: 'действует', used: 'использован', expired: 'срок вышел', cancelled: 'отменён' };

/** Строка списка: одинаково для абонемента и сертификата */
interface Sold {
  id: number;
  kind: 'pass' | 'gift';
  title: string;
  sub: string;
  left: string;
  state: PrepaidState;
  /** Сколько вернётся за остаток */
  refund: number;
  returned: number;
}

const dates = (x: { soldAt: string; expiresAt: string | null }) => `продан ${formatDate(x.soldAt)}${x.expiresAt ? ` · до ${formatDate(x.expiresAt)}` : ''}`;
const passRow = (p: SalonPass): Sold => ({
  id: p.id,
  kind: 'pass',
  title: p.customerName,
  sub: `${p.name} · ${dates(p)}`,
  left: p.state === 'cancelled' ? '' : `${p.visitsLeft} из ${p.visitsTotal}`,
  state: p.state,
  refund: Math.round((p.price * p.visitsLeft) / p.visitsTotal),
  returned: p.refundAmount,
});
const giftRow = (g: SalonGiftSold): Sold => ({
  id: g.id,
  kind: 'gift',
  title: g.recipientName || g.buyerName || `Сертификат …${g.codeEnd}`,
  sub: `код …${g.codeEnd} · на ${formatUZS(g.amount)} · ${dates(g)}`,
  left: g.state === 'cancelled' ? '' : formatUZS(g.balance),
  state: g.state,
  refund: g.balance,
  returned: g.refundAmount,
});

/** Отмена с возвратом: сколько и как отдать клиенту решает касса, причина — в журнал */
function RefundSheet(props: { item: Sold; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const [reason, setReason] = createSignal('');
  const form = useFormError(() => [['reason', reason().trim().length < 2 ? 'Укажите причину' : undefined]]);
  const word = () => (props.item.kind === 'pass' ? 'Абонемент' : 'Сертификат');
  const submit = async () => {
    if (!form.valid()) return;
    const d = { id: props.item.id, reason: reason().trim(), refundMethod: method() };
    const r = await run(() => (props.item.kind === 'pass' ? rpc.salon.passes.cancel(d) : rpc.salon.gifts.cancel(d)), {
      success: `${word()} отменён, клиенту — ${formatUZS(props.item.refund)}`,
      onError: form.handle,
    });
    if (r) props.onDone();
  };
  return (
    <Sheet
      title={`${word()}: отменить и вернуть`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Отменить и вернуть" onPrimary={() => submit()} loading={pending()} tone="danger" />}
    >
      <div class="text-[13px] text-muted-foreground">
        {props.item.title} · {props.item.sub}
      </div>
      <TotalDue label={`За остаток (${props.item.left})`} value={formatUZS(props.item.refund)} />
      <Field label="Как вернуть">
        <Segmented
          block
          value={method()}
          onChange={setMethod}
          options={[
            { value: 'cash', label: 'Наличными' },
            { value: 'card', label: 'На карту' },
          ]}
        />
      </Field>
      <Field label="Причина *" error={form.of('reason')}>
        <Input value={reason()} maxLength={200} placeholder="Клиент переезжает" onInput={(e) => setReason(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

/** Проданные абонементы или сертификаты: сколько осталось и отмена с возвратом. Живой: проданное на другой кассе видно сразу */
export default function SoldPrepaid(props: { kind: 'pass' | 'gift' }) {
  const { can, watches } = useAuth();
  const [q, setQ] = createSignal('');
  const list = createLiveQuery({
    source: q,
    fetch: async (text): Promise<Sold[]> => (props.kind === 'pass' ? (await rpc.salon.passes.list({ q: text })).map(passRow) : (await rpc.salon.gifts.list({ q: text })).map(giftRow)),
    topics: ['salon'],
  });
  const [back, setBack] = createSignal<Sold | null>(null);
  const refunds = () => can('visits.void') && !watches();
  return (
    <>
      <SearchBox placeholder={props.kind === 'pass' ? 'Имя или телефон клиента' : 'Имя или код целиком'} value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Поиск" />
      <Show when={list.error()}>
        <ErrorState message={list.error()} onRetry={list.refresh} />
      </Show>
      <Show when={list.data()} fallback={<Skeleton lines={4} />}>
        {(rows) => (
          <Busy on={list.changing()}>
            <Show when={rows().length > 0} fallback={<EmptyState icon={props.kind === 'pass' ? 'wallet' : 'gift'} title={q() ? 'Ничего не нашлось' : 'Ещё не продавали'} />}>
              <div class={cardList}>
                <For each={rows()}>
                  {(x) => (
                    <div {...cardItem()} style={{ opacity: x.state === 'active' ? 1 : 0.65 }}>
                      <div class={itemMain}>
                        <div class={itemTitle}>{x.title}</div>
                        <div class={itemSub}>{x.sub}</div>
                        <Show when={x.state === 'cancelled' && x.returned > 0}>
                          <div class={itemSub}>возвращено {formatUZS(x.returned)}</div>
                        </Show>
                      </div>
                      <div class={itemSide}>
                        <b class="tabular-nums">{x.left}</b>
                        <Badge tone={TONE[x.state]}>{WORD[x.state]}</Badge>
                      </div>
                      <Show when={refunds() && (x.state === 'active' || x.state === 'expired')}>
                        <Menu label={x.title} items={[{ label: 'Отменить с возвратом', icon: 'undo', danger: true, onClick: () => setBack({ ...x }) }]} />
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Busy>
        )}
      </Show>
      <Show when={back()} keyed>
        {(item) => (
          <RefundSheet
            item={item}
            onClose={() => setBack(null)}
            onDone={() => {
              setBack(null);
              void list.refresh();
            }}
          />
        )}
      </Show>
    </>
  );
}
