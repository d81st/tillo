/** @jsxImportSource solid-js */
import { createSignal, For, Index, Show, untrack } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime, formatUZS } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, ErrorState, Field, MoneyInput, Segmented, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../solid/shared/ui';
import * as barApi from '../bar.api';

interface Supplier {
  id: number;
  name: string;
  phone: string;
  note: string;
  isActive: boolean;
  receipts: number;
  lastReceiptAt: string | null;
  bought?: number;
  paid?: number;
  debt?: number;
}

interface SupplierCard extends Supplier {
  receiptsList: Array<{ id: number; total: number; itemsCount: number; createdAt: string; comment: string; by: string | null; paidAtReceipt: number }>;
  payments: Array<{ id: number; amount: number; method: 'cash' | 'card'; note: string; createdAt: string; receiptId: number | null; cancelled: boolean; by: string | null }>;
}

/** Долг поставщику меняют приход товара, оплата долга и удалённый расход «Закупка» */
const TOPICS = ['suppliers', 'products', 'expenses'];

/**
 * Поставщики (как SuppliersSheet.tsx): сколько кому должны, приходы и оплаты; оплата долга частями. Список и карточка —
 * живые: приход на другой кассе или оплата из «Расходов» меняют долг сразу, без повторного открытия.
 */
export default function SuppliersSheet(props: { onClose: () => void }) {
  const { can } = useAuth();
  const list = createLiveQuery({ fetch: () => barApi.listSuppliers<{ suppliers: Supplier[]; totalDebt: number | null }>(), topics: TOPICS });
  const [open, setOpen] = createSignal<number | null>(null);
  const [editing, setEditing] = createSignal<Supplier | 'new' | null>(null);
  const manager = () => can('bar.manage');
  const rows = () => list.data()?.suppliers ?? [];
  const totalDebt = () => list.data()?.totalDebt;
  return (
    <>
      <Sheet title="Поставщики" onClose={props.onClose} wide>
        <Show when={totalDebt() !== null && totalDebt() !== undefined}>
          <div class={cn('flex items-baseline justify-between rounded-md px-3 py-2.5', totalDebt()! > 0 ? 'bg-[var(--debt-soft)]' : 'bg-surface-2')}>
            <span class="text-[14px] font-semibold">Должны поставщикам</span>
            <b class={cn('font-mono text-[20px] tabular-nums', totalDebt()! > 0 && 'text-money-debt')}>{formatUZS(totalDebt()!)}</b>
          </div>
        </Show>
        <Show when={manager()}>
          <Button tone="secondary" size="sm" icon="plus" class="self-start" onClick={() => setEditing('new')}>
            Поставщик
          </Button>
        </Show>
        <Show when={list.error()}>
          <ErrorState message={list.error()} onRetry={list.refresh} />
        </Show>
        <Show when={list.data() || !list.loading()} fallback={<Skeleton lines={4} />}>
          <Show when={rows().length > 0} fallback={<EmptyState icon="box" title="Поставщиков пока нет" text="Поставщик добавится сам, когда вы впишете его в приход товара. Или добавьте заранее." />}>
            <div class={cardList}>
              <For each={rows()}>
                {(s) => (
                  <button type="button" {...cardItem({ button: true })} onClick={() => setOpen(s.id)} disabled={s.debt === undefined}>
                    <div class={itemMain}>
                      <div class={itemTitle}>
                        {s.name}{' '}
                        <Show when={!s.isActive}>
                          <Badge>скрыт</Badge>
                        </Show>
                      </div>
                      <div class={itemSub}>
                        {s.receipts} {s.receipts === 1 ? 'приход' : 'приходов'}
                        {s.lastReceiptAt ? ` · последний ${formatDateTime(s.lastReceiptAt)}` : ''}
                        {s.phone ? ` · ${s.phone}` : ''}
                      </div>
                    </div>
                    <Show when={s.debt !== undefined}>
                      <div class={itemSide}>
                        <Show when={s.debt! > 0} fallback={<span class="text-[13px] text-money-in">долга нет</span>}>
                          <b class="text-money-debt tabular-nums">{formatUZS(s.debt!)}</b>
                        </Show>
                        <Show when={s.bought}>
                          <span class="text-[12px] text-muted-foreground">куплено {formatUZS(s.bought!)}</span>
                        </Show>
                      </div>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </Sheet>
      <Show when={open()} keyed>
        {(id) => <SupplierCardSheet id={id} onClose={() => setOpen(null)} onEdit={(s) => setEditing(s)} />}
      </Show>
      <Show when={editing()} keyed>
        {(e) => <SupplierEditSheet supplier={e === 'new' ? null : e} onClose={() => setEditing(null)} onDone={() => setEditing(null)} />}
      </Show>
    </>
  );
}

function SupplierCardSheet(props: { id: number; onClose: () => void; onEdit: (s: Supplier) => void }) {
  const { can, hasModule } = useAuth();
  const card = createLiveQuery({ fetch: () => barApi.getSupplier<SupplierCard>(props.id), topics: TOPICS });
  const [paying, setPaying] = createSignal(false);
  const s = card.data;
  const canPay = () => can('expenses.manage') && hasModule('expenses');
  const owes = () => canPay() && (s()?.debt ?? 0) > 0;
  return (
    <>
      <Sheet
        title={s()?.name ?? 'Поставщик'}
        onClose={props.onClose}
        wide
        footer={
          <Show when={s()}>
            <SheetActions onCancel={props.onClose} cancelText="Закрыть" primaryText={owes() ? 'Оплатить долг' : undefined} onPrimary={owes() ? () => setPaying(true) : undefined} />
          </Show>
        }
      >
        <Show when={card.error()}>
          <ErrorState message={card.error()} onRetry={card.refresh} />
        </Show>
        <Show when={s()} fallback={<Skeleton lines={5} />}>
          {(c) => (
            <>
              <div class="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">
                <Index
                  each={[
                    ['Куплено', c().bought ?? 0, ''],
                    ['Оплачено', c().paid ?? 0, ''],
                    ['Долг', c().debt ?? 0, (c().debt ?? 0) > 0 ? 'text-money-debt' : 'text-money-in'],
                  ] as const}
                >
                  {(x) => (
                    <div class="rounded-md bg-surface-2 px-3 py-2">
                      <div class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">{x()[0]}</div>
                      <b class={cn('font-mono text-[16px] whitespace-nowrap tabular-nums max-[420px]:text-[13px]', x()[2])}>{formatUZS(x()[1])}</b>
                    </div>
                  )}
                </Index>
              </div>
              <Show when={c().phone || c().note}>
                <div class="text-[14px] text-muted-foreground">
                  <Show when={c().phone}>
                    <a href={`tel:${c().phone}`} class="text-primary">
                      {c().phone}
                    </a>
                  </Show>
                  {c().phone && c().note ? ' · ' : ''}
                  {c().note}
                </div>
              </Show>
              <Show when={can('bar.manage')}>
                <Button tone="ghost" size="sm" icon="edit" class="self-start" onClick={() => props.onEdit(c())}>
                  Изменить
                </Button>
              </Show>
              <div>
                <b>Приходы</b>
                <Show when={c().receiptsList.length > 0} fallback={<div class="mt-1 text-[14px] text-muted-foreground">Приходов от этого поставщика ещё не было.</div>}>
                  <div class={cn(lineStack, 'mt-2')}>
                    <For each={c().receiptsList}>
                      {(r) => (
                        <div {...lineRow()}>
                          <span class={lineLabel}>
                            <span>
                              Приход #{r.id} · {r.itemsCount} поз.
                              <small style={{ display: 'block' }}>
                                {formatDateTime(r.createdAt)}
                                {r.by ? ` · ${r.by}` : ''}
                                {r.paidAtReceipt > 0 ? ` · оплачено сразу ${formatUZS(r.paidAtReceipt)}` : ' · в долг'}
                              </small>
                            </span>
                          </span>
                          <span class={lineValue}>{formatUZS(r.total)}</span>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
              <Show when={c().payments.length > 0}>
                <div>
                  <b>Оплаты</b>
                  <div class={cn(lineStack, 'mt-2')}>
                    <For each={c().payments}>
                      {(p) => (
                        <div {...lineRow()}>
                          <span class={lineLabel}>
                            <span class={p.cancelled ? 'line-through opacity-60' : undefined}>
                              {p.method === 'cash' ? 'Из кассы' : 'Картой'}
                              {p.receiptId ? ` · при приходе #${p.receiptId}` : ''}
                              {p.note && !p.receiptId ? ` · ${p.note}` : ''}
                              <small style={{ display: 'block' }}>
                                {formatDateTime(p.createdAt)}
                                {p.by ? ` · ${p.by}` : ''}
                                {p.cancelled ? ' · расход удалён — не считается' : ''}
                              </small>
                            </span>
                          </span>
                          <span class={cn(lineValue, !p.cancelled && 'text-money-in')}>{formatUZS(p.amount)}</span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </>
          )}
        </Show>
      </Sheet>
      <Show when={paying() && s()}>
        <PaySheet supplier={s()!} onClose={() => setPaying(false)} onDone={() => setPaying(false)} />
      </Show>
    </>
  );
}

function PaySheet(props: { supplier: SupplierCard; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const debt = () => props.supplier.debt ?? 0;
  const [amount, setAmount] = createSignal<number | null>(untrack(debt));
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const [note, setNote] = createSignal('');
  const form = useFormError(() => [['amount', !amount() ? 'Укажите сумму' : amount()! > debt() ? `Больше долга: ${formatUZS(debt())}` : false]]);
  async function submit() {
    if (!form.valid()) return;
    const sum = amount() ?? 0;
    const r = await run(() => barApi.paySupplier(props.supplier.id, { amount: sum, method: method(), note: note().trim() }), {
      success: `Оплачено ${formatUZS(sum)} — «${props.supplier.name}»`,
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title={`Оплата — ${props.supplier.name}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={`Оплатить${amount() ? ` · ${formatUZS(amount()!)}` : ''}`} onPrimary={submit} loading={pending()} />}
    >
      <div class="text-[14px] text-muted-foreground">
        Долг: <b class="text-money-debt">{formatUZS(debt())}</b>. Можно оплатить частью — остаток останется долгом.
      </div>
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} autofocus />
      </Field>
      <Field label="Откуда" hint={method() === 'cash' ? 'Из кассы открытой смены — расход «Закупка».' : 'Картой или переводом — расход «Закупка».'}>
        <Segmented
          block
          value={method()}
          onChange={setMethod}
          options={[
            { value: 'cash', label: 'Из кассы' },
            { value: 'card', label: 'Картой / переводом' },
          ]}
        />
      </Field>
      <Field label="Комментарий">
        <Input type="text" value={note()} maxLength={200} placeholder="Необязательно" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

function SupplierEditSheet(props: { supplier: Supplier | null; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const supplier = untrack(() => props.supplier);
  const [name, setName] = createSignal(supplier?.name ?? '');
  const [phone, setPhone] = createSignal(supplier?.phone ?? '');
  const [note, setNote] = createSignal(supplier?.note ?? '');
  const [isActive, setActive] = createSignal(supplier?.isActive ?? true);
  const form = useFormError(() => [['name', !name().trim() && 'Укажите название поставщика']]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => barApi.saveSupplier(supplier?.id, { name: name().trim(), phone: phone().trim(), note: note().trim(), isActive: isActive() }), {
      success: supplier ? 'Поставщик сохранён' : 'Поставщик добавлен',
      onError: form.handle,
    });
    if (r) props.onDone();
  }
  return (
    <Sheet
      title={supplier ? 'Поставщик' : 'Новый поставщик'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={supplier ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}
    >
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={80} placeholder="ООО «Оптовик», Рустам с рынка" onInput={(e) => setName(e.currentTarget.value)} ref={(el) => queueMicrotask(() => el.focus())} />
      </Field>
      <Field label="Телефон" error={form.of('phone')}>
        <Input type="tel" inputmode="tel" value={phone()} maxLength={20} placeholder="+998 XX XXX XX XX" onInput={(e) => setPhone(e.currentTarget.value)} />
      </Field>
      <Field label="Заметка" error={form.of('note')}>
        <Input type="text" value={note()} maxLength={200} placeholder="Что возит, когда приезжает" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
      <Show when={supplier}>
        <Switch checked={isActive()} onChange={setActive} label="Показывать в списке прихода" description="Скрытый поставщик остаётся в истории и долгах" />
      </Show>
    </Sheet>
  );
}
