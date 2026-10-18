import { useEffect, useState } from 'react';
import { api } from '../shared/api';
import { formatDateTime, formatUZS, UNIT_LABELS, categoryLabel } from '../shared/format';
import { Field, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Switch, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../shared/ui';
import type { Product } from '../shared/types';
import { intRange, money, required } from '../shared/validate';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';

interface Form {
  name: string;
  category: string;
  price: number | null;
  costPrice: number | null;
  stockQty: string;
  unit: Product['unit'];
  lowStockThreshold: string;
  trackStock: boolean;
  barcode: string;
  isPinned: boolean;
  isActive: boolean;
}

/** Карточка товара: название · категория · цена · себестоимость · остаток · единица */
export function ProductSheet({ product, categories, onClose, onDone }: { product: Product | null; categories: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [f, setF] = useState<Form>(
    product
      ? {
          name: product.name,
          category: product.category,
          price: product.price,
          costPrice: product.costPrice,
          stockQty: String(product.stockQty),
          unit: product.unit,
          lowStockThreshold: String(product.lowStockThreshold),
          trackStock: product.trackStock,
          barcode: product.barcode,
          isPinned: product.isPinned,
          isActive: product.isActive,
        }
      : { name: '', category: '', price: null, costPrice: null, stockQty: '', unit: 'pcs', lowStockThreshold: '3', trackStock: true, barcode: '', isPinned: false, isActive: true },
  );
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const margin = f.price && f.costPrice ? f.price - f.costPrice : null;
  const form = useFormError([
    ['name', required(f.name, 'Укажите название товара')],
    ['price', money(f.price, 'Укажите цену — можно 0', 0)],
    ['stockQty', !product && f.trackStock && intRange(f.stockQty, 0, 100000, 'Остаток — целое число от 0', { optional: true })],
    ['lowStockThreshold', f.trackStock && intRange(f.lowStockThreshold, 0, 100000, 'Порог — целое число от 0', { optional: true })],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: f.name.trim(),
      category: f.category.trim(),
      price: f.price ?? 0,
      costPrice: f.costPrice ?? 0,
      unit: f.unit,
      lowStockThreshold: Number(f.lowStockThreshold) || 0,
      trackStock: f.trackStock,
      barcode: f.barcode.trim(),
      isPinned: f.isPinned,
      isActive: f.isActive,
      sortOrder: product?.sortOrder ?? 0,
      stockQty: product ? undefined : Number(f.stockQty) || 0,
    };
    const r = await run(() => api(product ? `/api/products/${product.id}` : '/api/products', { method: product ? 'PUT' : 'POST', body }), {
      success: product ? 'Товар сохранён' : 'Товар добавлен',
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet
      title={product ? 'Редактировать товар' : 'Новый товар'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={product ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}
    >
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={f.name} maxLength={60} placeholder="Coca-Cola 0.5" onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Категория" hint="Без категории — если пусто">
        <Input type="text" list="product-categories" value={f.category} maxLength={40} placeholder="Напитки" onChange={(e) => set({ category: e.target.value })} />
        <datalist id="product-categories">
          {categories.filter(Boolean).map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c)}
            </option>
          ))}
        </datalist>
      </Field>
      <div className={formRow}>
        <Field label="Цена *" error={form.of('price')}>
          <MoneyInput value={f.price} onChange={(price) => set({ price })} />
        </Field>
        <Field label="Себестоимость" hint={margin !== null ? `маржа ${formatUZS(margin)}` : undefined} error={form.of('costPrice')}>
          <MoneyInput value={f.costPrice} onChange={(costPrice) => set({ costPrice })} />
        </Field>
      </div>
      <div className={formRow}>
        {!product ? (
          <Field label="Остаток" error={form.of('stockQty')}>
            <NumberStepper value={f.stockQty} onChange={(stockQty) => set({ stockQty })} min={0} max={100000} suffix={UNIT_LABELS[f.unit]} disabled={!f.trackStock} label="Остаток" />
          </Field>
        ) : (
          <Field label="Остаток" hint="Меняется приходом / инвентаризацией">
            <Input type="text" value={`${product.stockQty} ${UNIT_LABELS[product.unit]}`} readOnly />
          </Field>
        )}
        <Field label="Единица">
          <NativeSelect value={f.unit} onChange={(e) => set({ unit: e.target.value as Product['unit'] })}>
            <option value="pcs">шт</option>
            <option value="l">л</option>
            <option value="kg">кг</option>
            <option value="portion">порция</option>
          </NativeSelect>
        </Field>
      </div>
      <Field label="Порог «мало на складе»" error={form.of('lowStockThreshold')}>
        <NumberStepper value={f.lowStockThreshold} onChange={(lowStockThreshold) => set({ lowStockThreshold })} min={0} max={100000} suffix={UNIT_LABELS[f.unit]} disabled={!f.trackStock} label="Порог «мало на складе»" />
      </Field>
      <Field label="Штрихкод / быстрый код">
        <Input type="text" value={f.barcode} maxLength={40} placeholder="Необязательно" onChange={(e) => set({ barcode: e.target.value })} />
      </Field>
      <Switch checked={!f.trackStock} onChange={(v) => set({ trackStock: !v })} label="Не списывать остаток" description="Для услуг: аренда кия, час на приставке" />
      <Switch checked={f.isPinned} onChange={(isPinned) => set({ isPinned })} label="Закрепить в быстрой продаже" description="Всегда на пульте в «Быстрой продаже»" />
      <Switch checked={f.isActive} onChange={(isActive) => set({ isActive })} label="Показывать в продаже" />
    </Sheet>
  );
}

interface Move {
  id: number;
  qtyDelta: number;
  kind: string;
  unitCost: number | null;
  comment: string;
  createdAt: string;
  saleId: number | null;
  createdBy: string | null;
}

const MOVE_LABELS: Record<string, string> = { in: 'Приход', sale: 'Продажа', sale_cancel: 'Отмена продажи', writeoff: 'Списание', inventory: 'Инвентаризация' };

/** Склад товара: приход, списание (с причиной), инвентаризация + история движений */
export function StockSheet({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [kind, setKind] = useState<'in' | 'writeoff' | 'inventory'>('in');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState<number | null>(product.costPrice || null);
  const [comment, setComment] = useState('');
  const [moves, setMoves] = useState<Move[]>([]);

  useEffect(() => {
    api<Move[]>(`/api/products/${product.id}/moves`).then(setMoves).catch(() => setMoves([]));
  }, [product.id]);

  const n = Number(qty);
  const after = kind === 'in' ? product.stockQty + n : kind === 'writeoff' ? product.stockQty - n : n;
  const form = useFormError([
    ['qty', kind === 'inventory' ? intRange(qty, 0, 100000, 'Укажите фактический остаток — целое число от 0') : intRange(qty, 1, 100000, 'Укажите количество — целое число больше 0')],
    ['comment', kind === 'writeoff' && comment.trim().length < 2 && 'Укажите причину списания'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () => api(`/api/products/${product.id}/stock`, { method: 'POST', body: { kind, qty: n, unitCost: kind === 'in' ? cost ?? undefined : undefined, comment: comment.trim() } }),
      { success: 'Остаток обновлён', onError: form.handle },
    );
    if (r) onDone();
  }

  return (
    <Sheet
      title={`Склад — ${product.name}`}
      onClose={onClose}
      locked={pending}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={kind === 'in' ? 'Оприходовать' : kind === 'writeoff' ? 'Списать' : 'Сохранить остаток'}
          tone={kind === 'writeoff' ? 'danger' : 'primary'}
          onPrimary={submit}
          loading={pending}
        />
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">Сейчас на складе</span>
        <b className="tabular-nums">{product.stockQty} {UNIT_LABELS[product.unit]}</b>
      </div>
      <Segmented block value={kind} onChange={setKind} options={[{ value: 'in', label: 'Приход' }, { value: 'writeoff', label: 'Списание' }, { value: 'inventory', label: 'Инвентаризация' }]} />
      <Field label={kind === 'inventory' ? 'Фактический остаток *' : 'Количество *'} error={form.of('qty')} hint={qty !== '' ? `Станет: ${after} ${UNIT_LABELS[product.unit]}` : undefined}>
        <NumberStepper value={qty} onChange={setQty} min={kind === 'inventory' ? 0 : 1} max={100000} suffix={UNIT_LABELS[product.unit]} label="Количество" />
      </Field>
      {kind === 'in' && (
        <Field label="Закупочная цена за единицу" hint="Обновит себестоимость товара">
          <MoneyInput value={cost} onChange={setCost} />
        </Field>
      )}
      <Field label={kind === 'writeoff' ? 'Причина *' : 'Комментарий'} error={form.of('comment')}>
        <Input type="text" value={comment} maxLength={200} placeholder={kind === 'writeoff' ? 'Просрочка, бой…' : 'Необязательно'} onChange={(e) => setComment(e.target.value)} />
      </Field>
      {moves.length > 0 && (
        <div>
          <b>Движения</b>
          <div className={cn(lineStack, 'mt-3')}>
            {moves.slice(0, 20).map((m) => (
              <div {...lineRow()} key={m.id}>
                <span className={lineLabel}>
                  <span>
                    {MOVE_LABELS[m.kind] ?? m.kind}
                    {m.comment ? ` · ${m.comment}` : ''}
                    <small style={{ display: 'block' }}>
                      {formatDateTime(m.createdAt)}
                      {m.createdBy ? ` · ${m.createdBy}` : ''}
                    </small>
                  </span>
                </span>
                <span className={cn(lineValue, m.qtyDelta > 0 ? 'text-money-in print:text-black' : m.qtyDelta < 0 ? 'text-money-out print:text-black' : '')}>
                  {m.qtyDelta > 0 ? '+' : ''}
                  {m.qtyDelta}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
