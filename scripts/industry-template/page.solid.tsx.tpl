/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { formatDateTime, formatPhone, formatUZS } from '@/shared/format';
import CustomerPicker from '@/core/customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '@/core/customers/customers.value';
import PaymentPicker from '@/core/payments/components/PaymentPicker.solid';
import { buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '@/core/payments/payments.choice';
import { useAuth } from '@/solid/shared/auth';
import { createDebounced, createLiveQuery } from '@/solid/shared/hooks';
import { usePageRefresh } from '@/solid/shared/summary';
import { Input, Textarea } from '@/solid/components/ui/parts.solid';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, MoneyInput, Menu, SearchBox, Sheet, SheetActions, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError, type MenuItem } from '@/solid/shared/ui';
import { rpc } from '@/shared/rpc';
import { __UPPER___STATUS_LABELS, type __PASCAL__Item, type __PASCAL__Status } from './__KEY__.types';

const TONES: Record<__PASCAL__Status, 'info' | 'warning' | 'success' | 'neutral'> = { new: 'info', in_work: 'warning', done: 'success', cancelled: 'neutral' };
const STATUS_OPTIONS = [{ value: '' as __PASCAL__Status | '', label: 'Все' }, ...(Object.keys(__UPPER___STATUS_LABELS) as __PASCAL__Status[]).map((s) => ({ value: s as __PASCAL__Status | '', label: __UPPER___STATUS_LABELS[s] }))];

/**
 * __LABEL__: список записей, создание и правка, статус, оплата в общую кассу.
 * Живые данные (тема __KEY__): запись, статус и оплата с другого устройства появляются сами.
 */
export default function __PASCAL__Page() {
  const { can } = useAuth();
  const manage = () => can('__KEY__.manage');
  const payRight = () => can('__KEY__.pay');
  const [status, setStatus] = createSignal<__PASCAL__Status | ''>('');
  const [search, setSearch] = createSignal('');
  const q = createDebounced(search, 300);
  const data = createLiveQuery({
    source: () => [status(), q()] as const,
    fetch: ([s, text]) => rpc.__KEY__.list({ status: s || undefined, q: text || undefined }),
    topics: ['__KEY__', 'payments'],
  });
  usePageRefresh(() => data.refresh());
  const [edit, setEdit] = createSignal<__PASCAL__Item | 'new' | null>(null);
  const [payFor, setPayFor] = createSignal<__PASCAL__Item | null>(null);
  const { run } = useAction();

  const change = async (it: __PASCAL__Item, s: __PASCAL__Status) => {
    const r = await run(() => rpc.__KEY__.setStatus({ id: it.id, status: s }), { success: `«${it.title}»: ${__UPPER___STATUS_LABELS[s].toLowerCase()}` });
    if (r) void data.refresh();
  };
  const menu = (it: __PASCAL__Item): MenuItem[] => [
    ...(manage() ? [{ label: 'Изменить', icon: 'edit' as const, onClick: () => setEdit(it) }] : []),
    ...(manage() && it.status === 'new' ? [{ label: 'В работу', icon: 'play' as const, onClick: () => void change(it, 'in_work') }] : []),
    ...(manage() && (it.status === 'new' || it.status === 'in_work') ? [{ label: 'Готово', icon: 'check' as const, onClick: () => void change(it, 'done') }] : []),
    ...(manage() && it.status !== 'cancelled' && it.settled === 0 ? [{ label: 'Отменить', icon: 'close' as const, danger: true, onClick: () => void change(it, 'cancelled') }] : []),
  ];

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={data.refresh}>
        <Show when={manage()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')}>
            Запись
          </Button>
        </Show>
      </Toolbar>
      <Chips scroll value={status()} onChange={setStatus} options={STATUS_OPTIONS} />
      <div class="mt-3">
        <SearchBox value={search()} onInput={(e) => setSearch(e.currentTarget.value)} placeholder="Название или клиент" />
      </div>
      <Show when={data.error()}>
        <ErrorState message={data.error()} onRetry={data.refresh} />
      </Show>
      <Show
        when={data.data()}
        fallback={
          <div class="mt-3">
            <Skeleton card lines={4} />
          </div>
        }
      >
        {(d) => (
          <>
            <div class="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground">
              <span>
                В работе: <b class="text-foreground">{d().open}</b>
              </span>
              <span>
                К оплате: <b class="text-foreground tabular-nums">{formatUZS(d().unpaid)}</b>
              </span>
            </div>
            <div class={cardList}>
              <Show when={d().items.length > 0} fallback={<EmptyState icon="inbox" title="Записей нет" text={manage() ? 'Добавьте первую кнопкой «+ Запись».' : undefined} />}>
                <For each={d().items}>
                  {(it) => {
                    const left = () => it.amount - it.settled;
                    return (
                      <div {...cardItem()}>
                        <div class={itemMain}>
                          <div class={itemTitle}>{it.title}</div>
                          <div class={itemSub}>
                            {it.customerName ? `${it.customerName}${it.customerPhone ? ` · ${formatPhone(it.customerPhone)}` : ''} · ` : ''}
                            {formatDateTime(it.createdAt)}
                          </div>
                        </div>
                        <div class={itemSide}>
                          <b class="tabular-nums">{formatUZS(it.amount)}</b>
                          <div class="flex flex-wrap items-center justify-end gap-1.5">
                            <Badge tone={TONES[it.status]}>{__UPPER___STATUS_LABELS[it.status]}</Badge>
                            <Show when={it.status !== 'cancelled' && left() > 0}>
                              <Badge tone="warning">осталось {formatUZS(left())}</Badge>
                            </Show>
                          </div>
                        </div>
                        <Show when={payRight() && it.status !== 'cancelled' && left() > 0}>
                          <Button size="sm" onClick={() => setPayFor(it)}>
                            Оплата
                          </Button>
                        </Show>
                        <Menu items={menu(it)} />
                      </div>
                    );
                  }}
                </For>
              </Show>
            </div>
          </>
        )}
      </Show>
      <Show when={edit()}>
        {(e) => (
          <ItemSheet
            item={e() === 'new' ? null : (e() as __PASCAL__Item)}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
      <Show when={payFor()}>
        {(p) => (
          <PaySheet
            item={p()}
            onClose={() => setPayFor(null)}
            onDone={() => {
              setPayFor(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
    </div>
  );
}

/** Новая запись или её правка. Форма заполняется один раз: живые обновления списка не затирают набранное */
function ItemSheet(props: { item: __PASCAL__Item | null; onClose: () => void; onDone: () => void }) {
  const item = props.item;
  const { run, pending } = useAction();
  const [title, setTitle] = createSignal(item?.title ?? '');
  const [note, setNote] = createSignal(item?.note ?? '');
  const [amount, setAmount] = createSignal<number | null>(item?.amount ?? null);
  const [customer, setCustomer] = createSignal<CustomerValue>(item?.customerId ? { customerId: item.customerId, customerName: item.customerName ?? '', phone: item.customerPhone ?? '' } : emptyCustomer);
  const form = useFormError(() => [
    ['title', !title().trim() && 'Укажите название'],
    ['amount', amount() === null && 'Укажите сумму (0 — бесплатно)'],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const cu = customer();
    const body = { title: title().trim(), note: note().trim(), amount: amount() ?? 0, customerId: cu.customerId, customerName: cu.customerName.trim() || undefined, phone: cu.phone || undefined };
    const r = await run(() => rpc.__KEY__.save({ ...body, id: item?.id }), { success: item ? 'Запись изменена' : 'Запись добавлена', onError: form.handle });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title={item ? `Запись · ${item.title}` : 'Новая запись'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={item ? 'Сохранить' : 'Добавить'} onPrimary={() => void submit()} loading={pending()} />}
    >
      <div class="flex flex-col gap-3">
        <Field label="Название *" error={form.of('title')}>
          <Input value={title()} maxLength={120} onInput={(e) => setTitle(e.currentTarget.value)} autofocus />
        </Field>
        <CustomerPicker value={customer()} onChange={setCustomer} error={form.of('customerName')} />
        <Field label="Сумма *" error={form.of('amount')} hint={item && item.settled > 0 ? `Уже оплачено ${formatUZS(item.settled)} — меньше нельзя` : undefined}>
          <MoneyInput value={amount()} onChange={setAmount} />
        </Field>
        <Field label="Заметка">
          <Textarea rows={3} value={note()} maxLength={500} onInput={(e) => setNote(e.currentTarget.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

function PaySheet(props: { item: __PASCAL__Item; onClose: () => void; onDone: () => void }) {
  const item = props.item;
  const { run, pending } = useAction();
  const left = item.amount - item.settled;
  const [amount, setAmount] = createSignal<number | null>(left);
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const total = () => amount() ?? 0;
  const err = () => (total() <= 0 ? 'Укажите сумму' : total() > left ? `Не больше остатка: ${formatUZS(left)}` : choiceError(choice(), total(), false));
  const save = () => run(() => rpc.__KEY__.pay({ id: item.id, amount: total(), payments: buildFixedSettlement(choice(), total()).payments }), { success: 'Оплата принята' }).then((r) => r && props.onDone());
  return (
    <Sheet title={`Оплата · ${item.title}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={`Принять ${formatUZS(total())}`} onPrimary={() => void save()} loading={pending()} disabled={!!err()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Сумма" hint={`К оплате осталось ${formatUZS(left)}. Можно принять часть — предоплату`}>
          <MoneyInput value={amount()} onChange={setAmount} autofocus />
        </Field>
        <Show when={total() > 0 && total() <= left}>
          <PaymentPicker total={total()} value={choice()} onChange={setChoice} canDebt={false} />
        </Show>
        <Show when={err() && total() > 0}>
          <div class="text-[13px] text-money-out">{err()}</div>
        </Show>
      </div>
    </Sheet>
  );
}
