import { useEffect, useState } from 'react';
import { formatDateTime, formatQty, formatUZS, kgText, parseKg, UNIT_LABELS, categoryLabel } from '../../../shared/format';
import { Button, Field, FormStep, MoneyInput, MoreFields, NumberStepper, Segmented, Sheet, SheetActions, Switch, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../shared/ui';
import type { Product } from '../../catalog';
import BarcodeScanner from './BarcodeScanner';
import RecipeEditor, { recipeError, recipeTotal, type RecipeLine } from './RecipeEditor';
import { intRange, money, required } from '../../../shared/validate';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import * as barApi from '../bar.api';

/** Вес в кг строкой: пусто — можно, иначе число от 0 до 100 000 кг */
function kgCheck(v: string, msg: string): string | false {
  if (!v.trim()) return false;
  const g = parseKg(v);
  return g === null || g > 100_000_000 ? msg : false;
}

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
  ikpu: string;
  isPinned: boolean;
  isActive: boolean;
  /** На вес: цена за кг; остаток и порог в форме — килограммы строкой («2,5») */
  byWeight: boolean;
  /** false — сырьё для техкарт: на складе есть, в продаже нет */
  forSale: boolean;
}

/** Карточка товара: название · категория · цена · себестоимость · остаток · единица */
export function ProductSheet({
  product,
  categories,
  products = [],
  initialBarcode = '',
  onClose,
  onDone,
}: {
  product: Product | null;
  categories: string[];
  /** Все товары — для выбора продуктов техкарты */
  products?: Product[];
  /** Новый товар по отсканированному коду: штрихкод уже заполнен */
  initialBarcode?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const [f, setF] = useState<Form>(
    product
      ? {
          name: product.name,
          category: product.category,
          price: product.price,
          costPrice: product.costPrice,
          stockQty: product.byWeight ? kgText(product.stockQty) : String(product.stockQty),
          unit: product.unit,
          lowStockThreshold: product.byWeight ? kgText(product.lowStockThreshold) : String(product.lowStockThreshold),
          byWeight: !!product.byWeight,
          trackStock: product.trackStock,
          barcode: product.barcode,
          ikpu: product.ikpu ?? '',
          isPinned: product.isPinned,
          isActive: product.isActive,
          forSale: product.forSale !== false,
        }
      : { name: '', category: '', price: null, costPrice: null, stockQty: '', unit: 'pcs', lowStockThreshold: '3', trackStock: true, barcode: initialBarcode, ikpu: '', isPinned: false, isActive: true, byWeight: false, forSale: true },
  );
  const initialLines: RecipeLine[] = (product?.recipe?.items ?? []).map((i) => ({ ingredientId: i.ingredientId, qty: String(i.qty) }));
  const [lines, setLines] = useState<RecipeLine[]>(initialLines);
  // Техкарта — у блюда на порцию: у сырья и товара на вес её нет
  const recipeAllowed = f.forSale && !f.byWeight;
  const hasRecipe = recipeAllowed && lines.length > 0;
  const recipeCost = recipeTotal(lines, products);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const [scanBarcode, setScanBarcode] = useState(false);
  // Общий каталог группы: цена общая, но бизнес может поставить свою
  const [ownPrice, setOwnPrice] = useState(!!product?.ownPrice);
  const inGroup = !!product?.inGroupCatalog;
  const cost = hasRecipe ? recipeCost : f.costPrice;
  const margin = f.price && cost ? f.price - cost : null;
  const form = useFormError([
    ['name', required(f.name, 'Укажите название товара')],
    ['price', money(f.price, 'Укажите цену — можно 0', 0)],
    ['stockQty', !product && !hasRecipe && f.trackStock && (f.byWeight ? kgCheck(f.stockQty, 'Остаток в кг, например 12,5') : intRange(f.stockQty, 0, 100000, 'Остаток — целое число от 0', { optional: true }))],
    ['recipe', hasRecipe && recipeError(lines)],
    ['lowStockThreshold', !hasRecipe && f.trackStock && (f.byWeight ? kgCheck(f.lowStockThreshold, 'Порог в кг, например 2') : intRange(f.lowStockThreshold, 0, 100000, 'Порог — целое число от 0', { optional: true }))],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: f.name.trim(),
      category: f.category.trim(),
      price: f.price ?? 0,
      ownPrice: inGroup && ownPrice,
      // У блюда по техкарте себестоимость считается из продуктов; своего остатка нет
      costPrice: hasRecipe ? recipeCost : f.costPrice ?? 0,
      unit: f.byWeight ? 'kg' : f.unit,
      byWeight: f.byWeight,
      // На вес — граммы
      lowStockThreshold: f.byWeight ? parseKg(f.lowStockThreshold) ?? 0 : Number(f.lowStockThreshold) || 0,
      trackStock: hasRecipe ? false : f.trackStock,
      forSale: f.forSale,
      barcode: f.barcode.trim(),
      ikpu: f.ikpu.trim(),
      isPinned: f.isPinned,
      isActive: f.isActive,
      sortOrder: product?.sortOrder ?? 0,
      stockQty: product || hasRecipe ? undefined : f.byWeight ? parseKg(f.stockQty) ?? 0 : Number(f.stockQty) || 0,
    };
    const items = recipeAllowed ? lines.map((l) => ({ ingredientId: l.ingredientId, qty: Number(l.qty) })) : [];
    const recipeChanged = JSON.stringify(items) !== JSON.stringify(initialLines.map((l) => ({ ingredientId: l.ingredientId, qty: Number(l.qty) })));
    const r = await run(async () => {
      const saved = await barApi.saveProduct<{ id?: number }>(product?.id, body);
      const id = product?.id ?? saved.id;
      if (id && recipeChanged) await barApi.saveRecipe(id, { items });
      return saved;
    }, {
      success: product ? 'Товар сохранён' : 'Товар добавлен',
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <>
    <Sheet
      title={product ? 'Редактировать товар' : 'Новый товар'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={product ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}
    >
      <FormStep n={1} title="Товар и цена">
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
      <Switch
        checked={f.byWeight}
        onChange={(byWeight) => set({ byWeight, unit: byWeight ? 'kg' : f.unit === 'kg' ? 'kg' : f.unit })}
        label="Продаётся на вес"
        description="Цена за килограмм, на кассе вводят вес. Фрукты, мясо, сыр, конфеты"
      />
      <Switch
        checked={!f.forSale}
        onChange={(raw) => set({ forSale: !raw, trackStock: raw ? true : f.trackStock })}
        label="Сырьё для техкарт"
        description="Рис, мясо, мука: принимают и списывают на складе, продают только в блюдах"
      />
      {inGroup && (
        <Switch
          checked={ownPrice}
          onChange={(on) => {
            setOwnPrice(on);
            // Вернулись к цене группы — подставляем её
            if (!on && product?.groupPrice != null) set({ price: product.groupPrice });
          }}
          label="Своя цена в этом бизнесе"
          description="Товар из общего каталога группы: название, штрихкод и ИКПУ общие, остаток — свой"
        />
      )}
      <div className={formRow}>
        <Field
          label={f.byWeight ? 'Цена за кг *' : 'Цена *'}
          error={form.of('price')}
          hint={inGroup ? (ownPrice ? `Своя цена здесь · в группе ${formatUZS(product?.groupPrice ?? 0)}` : 'Цена группы — изменится во всех её бизнесах') : undefined}
        >
          <MoneyInput value={f.price} onChange={(price) => set({ price })} />
        </Field>
        {hasRecipe ? (
          <Field label="Себестоимость" hint={margin !== null ? `из техкарты · маржа ${formatUZS(margin)}` : 'из техкарты'}>
            <Input type="text" value={formatUZS(recipeCost)} readOnly />
          </Field>
        ) : (
          <Field label={f.byWeight ? 'Себестоимость за кг' : 'Себестоимость'} hint={margin !== null ? `маржа ${formatUZS(margin)}` : undefined} error={form.of('costPrice')}>
            <MoneyInput value={f.costPrice} onChange={(costPrice) => set({ costPrice })} />
          </Field>
        )}
      </div>
      </FormStep>

      <FormStep n={2} title="Остаток">
      {hasRecipe ? (
        <p className="text-[14px] text-muted-foreground">Своего остатка у блюда нет: продажа списывает продукты по техкарте.</p>
      ) : (
      <>
      <Switch checked={!f.trackStock} onChange={(v) => set({ trackStock: !v })} label="Не списывать остаток" description="Для услуг: аренда кия, час на приставке" />
      <div className={formRow}>
        {!product ? (
          <Field label={f.byWeight ? 'Остаток, кг' : 'Остаток'} error={form.of('stockQty')}>
            {f.byWeight ? (
              <Input type="text" inputMode="decimal" value={f.stockQty} placeholder="0" disabled={!f.trackStock} onChange={(e) => set({ stockQty: e.target.value.replace(/[^\d.,]/g, '') })} />
            ) : (
              <NumberStepper value={f.stockQty} onChange={(stockQty) => set({ stockQty })} min={0} max={100000} suffix={UNIT_LABELS[f.unit]} disabled={!f.trackStock} label="Остаток" />
            )}
          </Field>
        ) : (
          <Field label="Остаток" hint={f.byWeight !== !!product.byWeight ? 'Пересчитается в новые единицы при сохранении' : 'Меняется приходом / инвентаризацией'}>
            <Input type="text" value={formatQty(product.stockQty, product)} readOnly />
          </Field>
        )}
        {f.byWeight ? (
          <Field label="Единица">
            <Input type="text" value="кг (на вес)" readOnly />
          </Field>
        ) : (
        <Field label="Единица">
          <NativeSelect value={f.unit} onChange={(e) => set({ unit: e.target.value as Product['unit'] })}>
            <option value="pcs">шт</option>
            <option value="l">л</option>
            <option value="kg">кг</option>
            <option value="portion">порция</option>
          </NativeSelect>
        </Field>
        )}
      </div>
      <Field label={f.byWeight ? 'Порог «мало на складе», кг' : 'Порог «мало на складе»'} error={form.of('lowStockThreshold')}>
        {f.byWeight ? (
          <Input type="text" inputMode="decimal" value={f.lowStockThreshold} disabled={!f.trackStock} onChange={(e) => set({ lowStockThreshold: e.target.value.replace(/[^\d.,]/g, '') })} />
        ) : (
        <NumberStepper value={f.lowStockThreshold} onChange={(lowStockThreshold) => set({ lowStockThreshold })} min={0} max={100000} suffix={UNIT_LABELS[f.unit]} disabled={!f.trackStock} label="Порог «мало на складе»" />
        )}
      </Field>
      </>
      )}
      </FormStep>

      {recipeAllowed && (
        <MoreFields
          label="Техкарта — из чего готовят"
          summary={lines.length ? `${lines.length} прод. · себестоимость ${formatUZS(recipeCost)}` : 'для блюд: продажа спишет продукты со склада'}
          defaultOpen={lines.length > 0}
        >
          <p className="text-[13px] text-muted-foreground">Сколько продуктов уходит на одну порцию. Весовые — в граммах.</p>
          <RecipeEditor lines={lines} onChange={setLines} products={products} selfId={product?.id} />
          {form.of('recipe') && <div className="text-[13px] text-destructive">{form.of('recipe')}</div>}
        </MoreFields>
      )}

      <MoreFields label="Дополнительно" summary="штрихкод, быстрая продажа, показ в продаже" defaultOpen={!!f.barcode || f.isPinned || !f.isActive}>
        <Field
          label="Штрихкод / быстрый код"
          error={form.of('barcode')}
          hint={f.byWeight ? 'Для этикеток с весов: первые 7 цифр штрихкода этикетки (например 2200123) — касса сама возьмёт товар и вес' : undefined}
        >
          <div className="flex gap-2">
            <Input type="text" inputMode="numeric" value={f.barcode} maxLength={40} placeholder="Необязательно" onChange={(e) => set({ barcode: e.target.value })} className="min-w-0 flex-1" />
            <Button tone="secondary" icon="scan" onClick={() => setScanBarcode(true)} aria-label="Сканировать штрихкод камерой" />
          </div>
        </Field>
        <Field label="ИКПУ" hint="Для будущего фискального чека. До 17 цифр, можно заполнить заранее" error={form.of('ikpu')}>
          <Input value={f.ikpu} inputMode="numeric" maxLength={17} placeholder="Необязательно" onChange={(e) => set({ ikpu: e.target.value.replace(/\D/g, '') })} />
        </Field>
        <Switch checked={f.isPinned} onChange={(isPinned) => set({ isPinned })} label="Закрепить в быстрой продаже" description="Всегда на пульте в «Быстрой продаже»" />
        <Switch checked={f.isActive} onChange={(isActive) => set({ isActive })} label="Показывать в продаже" />
      </MoreFields>
    </Sheet>
    {scanBarcode && <BarcodeScanner title="Штрихкод товара" onScan={(code) => set({ barcode: code })} onClose={() => setScanBarcode(false)} />}
    </>
  );
}

interface Move {
  id: number;
  qtyDelta: number;
  kind: string;
  location: 'bar' | 'warehouse';
  unitCost: number | null;
  comment: string;
  createdAt: string;
  saleId: number | null;
  createdBy: string | null;
}

const MOVE_LABELS: Record<string, string> = {
  in: 'Приход',
  sale: 'Продажа',
  sale_cancel: 'Отмена продажи',
  writeoff: 'Списание',
  inventory: 'Инвентаризация',
  to_bar: 'Выдача в бар',
  to_warehouse: 'Возврат на склад',
  revision: 'Ревизия',
};

type StockKind = 'in' | 'to_bar' | 'to_warehouse' | 'writeoff' | 'inventory';
type Loc = 'bar' | 'warehouse';

/**
 * Движение товара: ведёт кассир (владелец и админ видят всё в истории и журнале).
 * Без отдельного склада — один остаток «на баре». Со складом: приход — на склад, «В бар» выдаёт со склада,
 * «На склад» возвращает; списать или выдать больше, чем есть, нельзя.
 */
export function StockSheet({ product, separate, readOnly, onClose, onDone }: { product: Product; separate: boolean; readOnly?: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [kind, setKind] = useState<StockKind>(separate ? (product.warehouseQty > 0 ? 'to_bar' : 'in') : 'in');
  const [loc, setLoc] = useState<Loc>('bar');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState<number | null>(product.costPrice || null);
  const [comment, setComment] = useState('');
  const [moves, setMoves] = useState<Move[]>([]);
  // Товар на вес: всё в граммах, на экране — килограммы
  const w = !!product.byWeight;
  const unit = w ? 'кг' : UNIT_LABELS[product.unit];
  const show = (q: number) => (w ? kgText(q) : String(q));

  useEffect(() => {
    barApi.listProductMoves<Move[]>(product.id).then(setMoves).catch(() => setMoves([]));
  }, [product.id]);

  const n = w ? parseKg(qty) ?? 0 : Number(qty) || 0;
  // Где меняется остаток: приход со складом — на склад; списание и инвентаризация — где выбрали
  const where: Loc = !separate ? 'bar' : kind === 'in' ? 'warehouse' : kind === 'writeoff' || kind === 'inventory' ? loc : 'bar';
  let bar = product.stockQty;
  let wh = product.warehouseQty;
  if (kind === 'in') where === 'bar' ? (bar += n) : (wh += n);
  if (kind === 'writeoff') where === 'bar' ? (bar -= n) : (wh -= n);
  if (kind === 'inventory') where === 'bar' ? (bar = n) : (wh = n);
  if (kind === 'to_bar') (bar += n), (wh -= n);
  if (kind === 'to_warehouse') (bar -= n), (wh += n);
  const max = kind === 'to_bar' ? product.warehouseQty : kind === 'to_warehouse' ? product.stockQty : kind === 'writeoff' ? (where === 'bar' ? product.stockQty : product.warehouseQty) : w ? 10_000_000 : 100000;

  const form = useFormError([
    [
      'qty',
      w
        ? (parseKg(qty) === null || (kind !== 'inventory' && n <= 0) ? (kind === 'inventory' ? 'Укажите фактический вес в кг, например 12,5' : 'Укажите вес в кг, например 2,5') : false) ||
            (n > max && `Больше нельзя: ${kind === 'to_bar' || (kind === 'writeoff' && where === 'warehouse') ? 'на складе' : 'на баре'} только ${show(max)} ${unit}`)
        : kind === 'inventory'
        ? intRange(qty, 0, 100000, 'Укажите фактический остаток — целое число от 0')
        : intRange(qty, 1, 100000, 'Укажите количество — целое число больше 0') || (n > max && `Больше нельзя: ${kind === 'to_bar' || (kind === 'writeoff' && where === 'warehouse') ? 'на складе' : 'на баре'} только ${max} ${unit}`),
    ],
    ['comment', kind === 'writeoff' && comment.trim().length < 2 && 'Укажите причину списания'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () =>
        barApi.moveStock(product.id, { kind, qty: n, location: separate ? where : undefined, unitCost: kind === 'in' ? cost ?? undefined : undefined, comment: comment.trim() }),
      { success: kind === 'to_bar' ? `Выдано в бар: ${show(n)} ${unit}` : kind === 'to_warehouse' ? `Возвращено на склад: ${show(n)} ${unit}` : 'Остаток обновлён', onError: form.handle },
    );
    if (r) onDone();
  }

  const kinds: Array<{ value: StockKind; label: string }> = separate
    ? [
        { value: 'in', label: 'Приход' },
        { value: 'to_bar', label: 'В бар' },
        { value: 'to_warehouse', label: 'На склад' },
        { value: 'writeoff', label: 'Списание' },
        { value: 'inventory', label: 'Пересчёт' },
      ]
    : [
        { value: 'in', label: 'Приход' },
        { value: 'writeoff', label: 'Списание' },
        { value: 'inventory', label: 'Пересчёт' },
      ];
  const primary = { in: 'Оприходовать', to_bar: 'Выдать в бар', to_warehouse: 'Вернуть на склад', writeoff: 'Списать', inventory: 'Сохранить остаток' }[kind];

  return (
    <Sheet
      title={product.name}
      onClose={onClose}
      locked={pending}
      footer={readOnly ? <SheetActions onCancel={onClose} cancelText="Закрыть" /> : <SheetActions onCancel={onClose} primaryText={primary} tone={kind === 'writeoff' ? 'danger' : 'primary'} onPrimary={submit} loading={pending} />}
    >
      <div className={cn('grid gap-2', separate ? 'grid-cols-2' : 'grid-cols-1')}>
        <div className="rounded-md bg-surface-2 px-3 py-2">
          <div className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">На баре</div>
          <b className="font-mono text-[20px] tabular-nums">{show(product.stockQty)}</b> <span className="text-muted-foreground">{unit}</span>
          {qty !== '' && bar !== product.stockQty && <div className="text-[13px] text-muted-foreground">станет {show(bar)}</div>}
        </div>
        {separate && (
          <div className="rounded-md bg-surface-2 px-3 py-2">
            <div className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">На складе</div>
            <b className="font-mono text-[20px] tabular-nums">{show(product.warehouseQty)}</b> <span className="text-muted-foreground">{unit}</span>
            {qty !== '' && wh !== product.warehouseQty && <div className="text-[13px] text-muted-foreground">станет {show(wh)}</div>}
          </div>
        )}
      </div>
      {readOnly ? (
        <div className="text-[14px] text-muted-foreground">Только просмотр: приход, списание и пересчёт делают администратор и кассиры. Ниже — вся история движения товара.</div>
      ) : (
      <>
      <Segmented block value={kind} onChange={(k) => { setKind(k); setQty(''); }} options={kinds} />
      {separate && (kind === 'writeoff' || kind === 'inventory') && (
        <Field label="Где">
          <Segmented block value={loc} onChange={setLoc} options={[{ value: 'bar', label: 'На баре' }, { value: 'warehouse', label: 'На складе' }]} />
        </Field>
      )}
      <Field
        label={kind === 'inventory' ? 'Сколько по факту *' : 'Количество *'}
        error={form.of('qty')}
        hint={kind === 'in' && separate ? 'Приход идёт на склад; на бар — кнопкой «В бар»' : kind === 'inventory' ? 'Пересчитали руками — впишите, сколько есть на самом деле' : undefined}
      >
        {w ? (
          <Input type="text" inputMode="decimal" value={qty} placeholder="кг, например 2,5" onChange={(e) => setQty(e.target.value.replace(/[^\d.,]/g, ''))} />
        ) : (
          <NumberStepper value={qty} onChange={setQty} min={kind === 'inventory' ? 0 : 1} max={Math.max(kind === 'inventory' ? 0 : 1, Math.min(100000, max))} suffix={unit} label="Количество" />
        )}
      </Field>
      {kind === 'in' && (
        <Field label={w ? 'Закупочная цена за кг' : 'Закупочная цена за единицу'} hint="Обновит себестоимость товара">
          <MoneyInput value={cost} onChange={setCost} />
        </Field>
      )}
      <Field label={kind === 'writeoff' ? 'Причина *' : 'Комментарий'} error={form.of('comment')}>
        <Input type="text" value={comment} maxLength={200} placeholder={kind === 'writeoff' ? 'Просрочка, бой…' : 'Необязательно'} onChange={(e) => setComment(e.target.value)} />
      </Field>
      </>
      )}
      {moves.length > 0 && (
        <div>
          <b>История</b>
          <div className={cn(lineStack, 'mt-3')}>
            {moves.slice(0, 30).map((m) => (
              <div {...lineRow()} key={m.id}>
                <span className={lineLabel}>
                  <span>
                    {MOVE_LABELS[m.kind] ?? m.kind}
                    {separate ? ` · ${m.location === 'bar' ? 'бар' : 'склад'}` : ''}
                    {m.comment ? ` · ${m.comment}` : ''}
                    <small style={{ display: 'block' }}>
                      {formatDateTime(m.createdAt)}
                      {m.createdBy ? ` · ${m.createdBy}` : ''}
                    </small>
                  </span>
                </span>
                <span className={cn(lineValue, m.qtyDelta > 0 ? 'text-money-in print:text-black' : m.qtyDelta < 0 ? 'text-money-out print:text-black' : '')}>
                  {m.qtyDelta > 0 ? '+' : ''}
                  {w ? `${kgText(m.qtyDelta)} кг` : m.qtyDelta}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
