import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatDateTime, formatUZS, itemQtyLabel, lineAmount, parseKg, UNIT_LABELS } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Button, EmptyState, Field, IconButton, MoneyInput, NumberStepper, SearchBox, Segmented, Sheet, SheetActions, Skeleton, cardItem, cardList, fieldMsg, itemMain, itemSide, itemSub, itemTitle, useAction, useToast } from '../../../shared/ui';
import type { Product } from '../../catalog';
import BarcodeScanner from './BarcodeScanner';
import { Input } from '@/components/ui/input';
import * as barApi from '../bar.api';

interface Line {
  product: Product;
  qty: string;
  cost: number | null;
  expires: string;
}

/**
 * Приход товара от поставщика одним документом: товары (поиском или сканером), количество,
 * закупочная цена. Остатки растут, закупочная цена обновляется. Оплатили сразу — расход «Закупка».
 */
export default function ReceiptSheet({ products, onClose, onDone, onHistory }: { products: Product[]; onClose: () => void; onDone: () => void; onHistory?: () => void }) {
  const { can, hasModule } = useAuth();
  const toast = useToast();
  const { run, pending } = useAction();
  const [supplier, setSupplier] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [q, setQ] = useState('');
  const [scan, setScan] = useState(false);
  const [paid, setPaid] = useState<'none' | 'cash' | 'card'>('none');
  // Сколько оплатить сейчас; пусто — весь приход
  const [paidAmount, setPaidAmount] = useState<number | null>(null);
  const suppliers = usePolling(() => barApi.listSuppliers<{ suppliers: Array<{ id: number; name: string; isActive: boolean; debt?: number }> }>(), 0);
  const known = (suppliers.data?.suppliers ?? []).find((x) => x.name.toLowerCase() === supplier.trim().toLowerCase());
  const [error, setError] = useState('');
  const canPay = can('expenses.manage') && hasModule('expenses');
  const active = products.filter((p) => p.isActive);
  const found = q.trim()
    ? active.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()) || (p.barcode && p.barcode === q.trim())).slice(0, 8)
    : [];
  // Товар на вес: в форме килограммы строкой, на сервер — граммы
  const qtyOf = (l: { product: Product; qty: string }) => (l.product.byWeight ? parseKg(l.qty) ?? 0 : Number(l.qty) || 0);
  const amountOf = (l: { product: Product; qty: string; cost: number | null }) => lineAmount(l.cost ?? 0, qtyOf(l), l.product.byWeight);
  const total = lines.reduce((s, l) => s + amountOf(l), 0);

  const add = (p: Product) => {
    setLines((ls) =>
      ls.some((l) => l.product.id === p.id)
        ? ls.map((l) => (l.product.id === p.id && !p.byWeight ? { ...l, qty: String((Number(l.qty) || 0) + 1) } : l))
        : [...ls, { product: p, qty: p.byWeight ? '' : '1', cost: p.costPrice || null, expires: '' }],
    );
    setQ('');
  };
  const byCode = (code: string) => {
    const p = active.find((x) => x.barcode && x.barcode === code);
    if (p) {
      add(p);
      toast.success(`${p.name} +1`);
    } else toast.error(`Товара со штрихкодом ${code} нет — сначала добавьте товар`);
  };
  const set = (id: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.product.id === id ? { ...l, ...patch } : l)));

  async function submit() {
    setError('');
    if (!lines.length) return setError('Добавьте товары');
    const bad = lines.find((l) => !(qtyOf(l) >= 1) || l.cost === null);
    if (bad) return setError(`«${bad.product.name}»: укажите количество и закупочную цену`);
    if (paid !== 'none' && paidAmount !== null && paidAmount > total) return setError('Оплачено больше суммы прихода');
    const r = await run(
      () =>
        barApi.createReceipt<{ total: number }>({
            supplier: supplier.trim(),
            items: lines.map((l) => ({ productId: l.product.id, qty: qtyOf(l), unitCost: l.cost ?? 0, expiresOn: l.expires || null })),
            paidMethod: paid === 'none' ? null : paid,
            paidAmount: paid !== 'none' && paidAmount !== null ? paidAmount : undefined,
          }),
      { success: 'Приход сохранён' },
    );
    if (r) onDone();
  }

  return (
    <>
      <Sheet
        title="Приход товара"
        onClose={onClose}
        locked={pending}
        wide
        footer={<SheetActions onCancel={onClose} primaryText={`Сохранить${total ? ` · ${formatUZS(total)}` : ''}`} onPrimary={submit} loading={pending} disabled={!lines.length} />}
      >
        <div className="flex flex-col gap-3">
          {onHistory && (
            <Button tone="ghost" size="sm" icon="history" className="self-start" onClick={onHistory}>
              История приходов
            </Button>
          )}
          <Field
            label="Поставщик"
            hint={
              known
                ? known.debt
                  ? `Уже должны: ${formatUZS(known.debt)}`
                  : 'Из списка поставщиков'
                : supplier.trim()
                  ? 'Новый поставщик — добавится в список'
                  : 'Укажите, чтобы вести долг поставщику'
            }
          >
            <Input type="text" list="receipt-suppliers" value={supplier} maxLength={80} placeholder="Выберите или впишите" onChange={(e) => setSupplier(e.target.value)} />
            <datalist id="receipt-suppliers">
              {(suppliers.data?.suppliers ?? []).filter((x) => x.isActive).map((x) => (
                <option key={x.id} value={x.name} />
              ))}
            </datalist>
          </Field>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <SearchBox
                value={q}
                placeholder="Найти товар или ввести штрихкод"
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || !q.trim()) return;
                  e.preventDefault();
                  const exact = active.find((p) => p.barcode && p.barcode === q.trim());
                  if (exact) add(exact);
                  else if (found.length === 1) add(found[0]);
                }}
              />
            </div>
            <Button tone="secondary" icon="scan" onClick={() => setScan(true)}>
              <span className="max-[420px]:hidden">Сканер</span>
            </Button>
          </div>
          {found.length > 0 && (
            <div className="flex flex-col gap-1 rounded-md border border-border p-1">
              {found.map((p) => (
                <button key={p.id} type="button" className="flex min-h-[44px] items-center justify-between gap-2 rounded-md px-2 text-left hover:bg-surface-2" onClick={() => add(p)}>
                  <span className="truncate">{p.name}</span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">закуп {formatUZS(p.costPrice)}</span>
                </button>
              ))}
            </div>
          )}

          {lines.length === 0 ? (
            <div className="text-[14px] text-muted-foreground">Найдите товар поиском или отсканируйте штрихкод — он добавится в приход.</div>
          ) : (
            <div className="flex flex-col gap-2">
              {lines.map((l) => (
                <div key={l.product.id} className="flex flex-col gap-2 rounded-md border border-border p-2.5">
                  <div className="flex items-center gap-2">
                    <b className="min-w-0 flex-1 truncate">{l.product.name}</b>
                    <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
                      {formatUZS(amountOf(l))}
                    </span>
                    <IconButton icon="trash" label={`Убрать «${l.product.name}»`} onClick={() => setLines((ls) => ls.filter((x) => x.product.id !== l.product.id))} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label={l.product.byWeight ? 'Вес, кг' : 'Количество'}>
                      {l.product.byWeight ? (
                        <Input type="text" inputMode="decimal" value={l.qty} placeholder="12,5" onChange={(e) => set(l.product.id, { qty: e.target.value.replace(/[^\d.,]/g, '') })} aria-label={`${l.product.name}: вес, кг`} />
                      ) : (
                        <NumberStepper value={l.qty} onChange={(qty) => set(l.product.id, { qty })} min={1} max={100000} suffix={UNIT_LABELS[l.product.unit]} label={`${l.product.name}: количество`} />
                      )}
                    </Field>
                    <Field label={l.product.byWeight ? 'Закуп за кг' : 'Закуп за шт.'}>
                      <MoneyInput value={l.cost} onChange={(cost) => set(l.product.id, { cost })} />
                    </Field>
                  </div>
                  <Field label="Срок годности" hint="Пусто — без срока">
                    <Input type="date" value={l.expires} onChange={(e) => set(l.product.id, { expires: e.target.value })} />
                  </Field>
                  {l.cost !== null && l.product.price > 0 && (
                    <div className={l.cost >= l.product.price ? 'text-[12.5px] text-money-out' : 'text-[12.5px] text-muted-foreground'}>
                      продажа {formatUZS(l.product.price)} · наценка {formatUZS(l.product.price - l.cost)}
                      {l.cost >= l.product.price ? ' — закуп не ниже цены продажи!' : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {canPay && (
            <Field
              label="Оплата поставщику"
              hint={
                paid === 'none'
                  ? supplier.trim()
                    ? `Весь приход — в долг поставщику${total ? ` (${formatUZS(total)})` : ''}. Оплатите позже в «Поставщиках».`
                    : 'Без поставщика долг не ведётся — товар просто поступит на склад.'
                  : paid === 'cash'
                    ? 'Из кассы открытой смены — расход «Закупка».'
                    : 'Картой — расход «Закупка».'
              }
            >
              <Segmented
                block
                value={paid}
                onChange={setPaid}
                options={[
                  { value: 'none', label: 'Не сейчас' },
                  { value: 'cash', label: 'Из кассы' },
                  { value: 'card', label: 'Картой' },
                ]}
              />
            </Field>
          )}
          {canPay && paid !== 'none' && (
            <Field
              label="Сколько оплатить сейчас"
              hint={
                paidAmount !== null && paidAmount < total
                  ? supplier.trim()
                    ? `Остаток ${formatUZS(total - paidAmount)} — в долг поставщику`
                    : 'Остаток без поставщика не учитывается как долг — укажите поставщика'
                  : 'Пусто — оплатить весь приход'
              }
            >
              <MoneyInput value={paidAmount} onChange={setPaidAmount} placeholder={total ? formatUZS(total) : undefined} />
            </Field>
          )}
          {error && <div className={fieldMsg}>{error}</div>}
        </div>
      </Sheet>
      {scan && <BarcodeScanner continuous onScan={byCode} onClose={() => setScan(false)} hint="Сканируйте товары по очереди — каждый скан добавляет одну штуку." />}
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

/** Последние приходы: кто, когда, от кого, на сколько */
export function ReceiptsSheet({ onClose }: { onClose: () => void }) {
  const data = usePolling(() => barApi.listReceipts<Receipt[]>(), 0);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Sheet title="Приходы товара" onClose={onClose} wide>
      {data.loading && !data.data ? (
        <Skeleton lines={4} />
      ) : (data.data ?? []).length === 0 ? (
        <EmptyState icon="box" title="Приходов пока нет" text="«Приход» — товар от поставщика: количество и закупочная цена." />
      ) : (
        <div className={cardList}>
          {(data.data ?? []).map((r) => (
            <button key={r.id} type="button" {...cardItem({ button: true })} onClick={() => setOpen(open === r.id ? null : r.id)}>
              <div className={itemMain}>
                <div className={itemTitle}>{r.supplier || 'Без поставщика'}</div>
                <div className={itemSub}>
                  {formatDateTime(r.createdAt)} · {r.itemsCount} поз.{r.createdBy ? ` · ${r.createdBy}` : ''}
                </div>
                {open === r.id && (
                  <div className="mt-2 flex flex-col gap-0.5 text-[13px]">
                    {r.items.map((i, k) => (
                      <div key={k} className="flex justify-between gap-2">
                        <span className="truncate">{itemQtyLabel(i.name, i.qty, i.byWeight ? 1000 : 1)}</span>
                        <span className="shrink-0 tabular-nums">{formatUZS(lineAmount(i.unitCost, i.qty, i.byWeight))}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(r.total)}</b>
                <span className="text-[12px] text-muted-foreground">
                  {(r.paidAtReceipt ?? 0) >= r.total && r.total > 0
                    ? r.paidMethod === 'card' ? 'оплачен картой' : 'оплачен из кассы'
                    : (r.paidAtReceipt ?? 0) > 0
                      ? `оплачено ${formatUZS(r.paidAtReceipt!)}`
                      : r.supplier ? 'в долг' : 'не оплачен'}
                </span>
              </div>
              <Icon name={open === r.id ? 'chevronDown' : 'chevronRight'} size={16} className="shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
