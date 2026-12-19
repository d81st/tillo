/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import { formatDateTime, formatUZS, itemQtyLabel, lineAmount, parseKg, UNIT_LABELS } from '../../../shared/format';
import type { Product } from '../../catalog/catalog.types';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, EmptyState, Field, IconButton, MoneyInput, NumberStepper, SearchBox, Segmented, Sheet, SheetActions, Skeleton, cardItem, cardList, fieldMsg, itemMain, itemSide, itemSub, itemTitle, useAction, useToast } from '../../../solid/shared/ui';
import BarcodeScanner from './BarcodeScanner.solid';
import * as barApi from '../bar.api';

interface Line {
  product: Product;
  qty: string;
  cost: number | null;
  expires: string;
}

/** Поставщики для подсказки в приходе: долг виден сразу после оплаты в другом окне */
const SUPPLIER_TOPICS = ['suppliers', 'products', 'expenses'];

/**
 * Приход товара от поставщика одним документом (как ReceiptSheet.tsx): товары (поиском или сканером), количество,
 * закупочная цена. Остатки растут, закупочная цена обновляется. Оплатили сразу — расход «Закупка».
 * Строки прихода — по месту: поле, в котором печатают, не пересоздаётся.
 */
export default function ReceiptSheet(props: { products: Product[]; onClose: () => void; onDone: () => void; onHistory?: () => void }) {
  const { can, hasModule } = useAuth();
  const toast = useToast();
  const { run, pending } = useAction();
  const [supplier, setSupplier] = createSignal('');
  const [lines, setLines] = createStore<Line[]>([]);
  const [q, setQ] = createSignal('');
  const [scan, setScan] = createSignal(false);
  const [paid, setPaid] = createSignal<'none' | 'cash' | 'card'>('none');
  // Сколько оплатить сейчас; пусто — весь приход
  const [paidAmount, setPaidAmount] = createSignal<number | null>(null);
  const suppliers = createLiveQuery({ fetch: () => barApi.listSuppliers<{ suppliers: Array<{ id: number; name: string; isActive: boolean; debt?: number }> }>(), topics: SUPPLIER_TOPICS });
  const known = () => (suppliers.data()?.suppliers ?? []).find((x) => x.name.toLowerCase() === supplier().trim().toLowerCase());
  const [error, setError] = createSignal('');
  const canPay = () => can('expenses.manage') && hasModule('expenses');
  const active = () => props.products.filter((p) => p.isActive);
  const found = () => {
    const s = q().trim();
    return s ? active().filter((p) => p.name.toLowerCase().includes(s.toLowerCase()) || (p.barcode && p.barcode === s)).slice(0, 8) : [];
  };
  // Товар на вес: в форме килограммы строкой, на сервер — граммы
  const qtyOf = (l: { product: Product; qty: string }) => (l.product.byWeight ? (parseKg(l.qty) ?? 0) : Number(l.qty) || 0);
  const amountOf = (l: { product: Product; qty: string; cost: number | null }) => lineAmount(l.cost ?? 0, qtyOf(l), l.product.byWeight);
  const total = () => lines.reduce((s, l) => s + amountOf(l), 0);

  const add = (p: Product) => {
    const i = lines.findIndex((l) => l.product.id === p.id);
    if (i < 0) setLines(lines.length, { product: p, qty: p.byWeight ? '' : '1', cost: p.costPrice || null, expires: '' });
    else if (!p.byWeight) setLines(i, 'qty', (v) => String((Number(v) || 0) + 1));
    setQ('');
  };
  const byCode = (code: string) => {
    const p = active().find((x) => x.barcode && x.barcode === code);
    if (p) {
      add(p);
      toast.success(`${p.name} +1`);
    } else toast.error(`Товара со штрихкодом ${code} нет — сначала добавьте товар`);
  };
  const set = (id: number, patch: Partial<Line>) => setLines((l) => l.product.id === id, patch);
  const kg = (id: number) => (e: InputEvent & { currentTarget: HTMLInputElement }) => {
    const v = e.currentTarget.value.replace(/[^\d.,]/g, '');
    if (e.currentTarget.value !== v) e.currentTarget.value = v;
    set(id, { qty: v });
  };

  async function submit() {
    setError('');
    if (!lines.length) return setError('Добавьте товары');
    const bad = lines.find((l) => !(qtyOf(l) >= 1) || l.cost === null);
    if (bad) return setError(`«${bad.product.name}»: укажите количество и закупочную цену`);
    const t = total();
    if (paid() !== 'none' && paidAmount() !== null && paidAmount()! > t) return setError('Оплачено больше суммы прихода');
    const r = await run(
      () =>
        barApi.createReceipt<{ total: number }>({
          supplier: supplier().trim(),
          items: lines.map((l) => ({ productId: l.product.id, qty: qtyOf(l), unitCost: l.cost ?? 0, expiresOn: l.expires || null })),
          paidMethod: paid() === 'none' ? null : paid(),
          paidAmount: paid() !== 'none' && paidAmount() !== null ? paidAmount() : undefined,
        }),
      { success: 'Приход сохранён' },
    );
    if (r) props.onDone();
  }

  return (
    <>
      <Sheet
        title="Приход товара"
        onClose={props.onClose}
        locked={pending()}
        wide
        footer={<SheetActions onCancel={props.onClose} primaryText={`Сохранить${total() ? ` · ${formatUZS(total())}` : ''}`} onPrimary={submit} loading={pending()} disabled={!lines.length} />}
      >
        <div class="flex flex-col gap-3">
          <Show when={props.onHistory}>
            <Button tone="ghost" size="sm" icon="history" class="self-start" onClick={() => props.onHistory!()}>
              История приходов
            </Button>
          </Show>
          <Field
            label="Поставщик"
            hint={known() ? (known()!.debt ? `Уже должны: ${formatUZS(known()!.debt!)}` : 'Из списка поставщиков') : supplier().trim() ? 'Новый поставщик — добавится в список' : 'Укажите, чтобы вести долг поставщику'}
          >
            <Input type="text" list="receipt-suppliers" value={supplier()} maxLength={80} placeholder="Выберите или впишите" onInput={(e) => setSupplier(e.currentTarget.value)} />
            <datalist id="receipt-suppliers">
              <For each={(suppliers.data()?.suppliers ?? []).filter((x) => x.isActive)}>{(x) => <option value={x.name} />}</For>
            </datalist>
          </Field>
          <div class="flex gap-2">
            <div class="min-w-0 flex-1">
              <SearchBox
                value={q()}
                placeholder="Найти товар или ввести штрихкод"
                onInput={(e) => setQ(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || !q().trim()) return;
                  e.preventDefault();
                  const exact = active().find((p) => p.barcode && p.barcode === q().trim());
                  if (exact) add(exact);
                  else if (found().length === 1) add(found()[0]);
                }}
              />
            </div>
            <Button tone="secondary" icon="scan" onClick={() => setScan(true)}>
              <span class="max-[420px]:hidden">Сканер</span>
            </Button>
          </div>
          <Show when={found().length > 0}>
            <div class="flex flex-col gap-1 rounded-md border border-border p-1">
              <For each={found()}>
                {(p) => (
                  <button type="button" class="flex min-h-[44px] items-center justify-between gap-2 rounded-md px-2 text-left hover:bg-surface-2" onClick={() => add(p)}>
                    <span class="truncate">{p.name}</span>
                    <span class="shrink-0 text-[13px] text-muted-foreground">закуп {formatUZS(p.costPrice)}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>

          <Show when={lines.length > 0} fallback={<div class="text-[14px] text-muted-foreground">Найдите товар поиском или отсканируйте штрихкод — он добавится в приход.</div>}>
            <div class="flex flex-col gap-2">
              <For each={lines}>
                {(l) => (
                  <div class="flex flex-col gap-2 rounded-md border border-border p-2.5">
                    <div class="flex items-center gap-2">
                      <b class="min-w-0 flex-1 truncate">{l.product.name}</b>
                      <span class="shrink-0 text-[13px] text-muted-foreground tabular-nums">{formatUZS(amountOf(l))}</span>
                      <IconButton icon="trash" label={`Убрать «${l.product.name}»`} onClick={() => setLines((ls) => ls.filter((x) => x.product.id !== l.product.id))} />
                    </div>
                    <div class="grid grid-cols-2 gap-2">
                      <Field label={l.product.byWeight ? 'Вес, кг' : 'Количество'}>
                        <Show
                          when={l.product.byWeight}
                          fallback={<NumberStepper value={l.qty} onChange={(qty) => set(l.product.id, { qty })} min={1} max={100000} suffix={UNIT_LABELS[l.product.unit]} label={`${l.product.name}: количество`} />}
                        >
                          <Input type="text" inputmode="decimal" value={l.qty} placeholder="12,5" onInput={kg(l.product.id)} aria-label={`${l.product.name}: вес, кг`} />
                        </Show>
                      </Field>
                      <Field label={l.product.byWeight ? 'Закуп за кг' : 'Закуп за шт.'}>
                        <MoneyInput value={l.cost} onChange={(cost) => set(l.product.id, { cost })} />
                      </Field>
                    </div>
                    <Field label="Срок годности" hint="Пусто — без срока">
                      <Input type="date" value={l.expires} onInput={(e) => set(l.product.id, { expires: e.currentTarget.value })} />
                    </Field>
                    <Show when={l.cost !== null && l.product.price > 0}>
                      <div class={l.cost! >= l.product.price ? 'text-[12.5px] text-money-out' : 'text-[12.5px] text-muted-foreground'}>
                        продажа {formatUZS(l.product.price)} · наценка {formatUZS(l.product.price - l.cost!)}
                        {l.cost! >= l.product.price ? ' — закуп не ниже цены продажи!' : ''}
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={canPay()}>
            <Field
              label="Оплата поставщику"
              hint={
                paid() === 'none'
                  ? supplier().trim()
                    ? `Весь приход — в долг поставщику${total() ? ` (${formatUZS(total())})` : ''}. Оплатите позже в «Поставщиках».`
                    : 'Без поставщика долг не ведётся — товар просто поступит на склад.'
                  : paid() === 'cash'
                    ? 'Из кассы открытой смены — расход «Закупка».'
                    : 'Картой — расход «Закупка».'
              }
            >
              <Segmented
                block
                value={paid()}
                onChange={setPaid}
                options={[
                  { value: 'none', label: 'Не сейчас' },
                  { value: 'cash', label: 'Из кассы' },
                  { value: 'card', label: 'Картой' },
                ]}
              />
            </Field>
          </Show>
          <Show when={canPay() && paid() !== 'none'}>
            <Field
              label="Сколько оплатить сейчас"
              hint={
                paidAmount() !== null && paidAmount()! < total()
                  ? supplier().trim()
                    ? `Остаток ${formatUZS(total() - paidAmount()!)} — в долг поставщику`
                    : 'Остаток без поставщика не учитывается как долг — укажите поставщика'
                  : 'Пусто — оплатить весь приход'
              }
            >
              <MoneyInput value={paidAmount()} onChange={setPaidAmount} placeholder={total() ? formatUZS(total()) : undefined} />
            </Field>
          </Show>
          <Show when={error()}>
            <div class={fieldMsg}>{error()}</div>
          </Show>
        </div>
      </Sheet>
      <Show when={scan()}>
        <BarcodeScanner continuous onScan={byCode} onClose={() => setScan(false)} hint="Сканируйте товары по очереди — каждый скан добавляет одну штуку." />
      </Show>
    </>
  );
}

interface Receipt {
  id: number;
  supplier: string;
  total: number;
  itemsCount: number;
  paidMethod: 'cash' | 'card' | null;
  /** Оплачено при приходе */
  paidAtReceipt?: number;
  createdAt: string;
  createdBy: string | null;
  items: Array<{ name: string; qty: number; unitCost: number; byWeight?: boolean }>;
}

/** Последние приходы (как ReceiptsSheet): кто, когда, от кого, на сколько. Приход с другой кассы появляется сам */
export function ReceiptsSheet(props: { onClose: () => void }) {
  const data = createLiveQuery({ fetch: () => barApi.listReceipts<Receipt[]>(), topics: ['products'] });
  const [open, setOpen] = createSignal<number | null>(null);
  return (
    <Sheet title="Приходы товара" onClose={props.onClose} wide>
      <Show when={data.data() || !data.loading()} fallback={<Skeleton lines={4} />}>
        <Show when={(data.data() ?? []).length > 0} fallback={<EmptyState icon="box" title="Приходов пока нет" text="«Приход» — товар от поставщика: количество и закупочная цена." />}>
          <div class={cardList}>
            <For each={data.data() ?? []}>
              {(r) => (
                <button type="button" {...cardItem({ button: true })} onClick={() => setOpen(open() === r.id ? null : r.id)}>
                  <div class={itemMain}>
                    <div class={itemTitle}>{r.supplier || 'Без поставщика'}</div>
                    <div class={itemSub}>
                      {formatDateTime(r.createdAt)} · {r.itemsCount} поз.{r.createdBy ? ` · ${r.createdBy}` : ''}
                    </div>
                    <Show when={open() === r.id}>
                      <div class="mt-2 flex flex-col gap-0.5 text-[13px]">
                        <For each={r.items}>
                          {(i) => (
                            <div class="flex justify-between gap-2">
                              <span class="truncate">{itemQtyLabel(i.name, i.qty, i.byWeight ? 1000 : 1)}</span>
                              <span class="shrink-0 tabular-nums">{formatUZS(lineAmount(i.unitCost, i.qty, i.byWeight))}</span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                  <div class={itemSide}>
                    <b class="tabular-nums">{formatUZS(r.total)}</b>
                    <span class="text-[12px] text-muted-foreground">
                      {(r.paidAtReceipt ?? 0) >= r.total && r.total > 0
                        ? r.paidMethod === 'card'
                          ? 'оплачен картой'
                          : 'оплачен из кассы'
                        : (r.paidAtReceipt ?? 0) > 0
                          ? `оплачено ${formatUZS(r.paidAtReceipt!)}`
                          : r.supplier
                            ? 'в долг'
                            : 'не оплачен'}
                    </span>
                  </div>
                  <Icon name={open() === r.id ? 'chevronDown' : 'chevronRight'} size={16} class="shrink-0 text-muted-foreground" />
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </Sheet>
  );
}
