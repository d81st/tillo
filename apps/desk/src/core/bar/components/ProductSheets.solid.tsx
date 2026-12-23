import { createSignal, For, Show, untrack } from 'solid-js';
import { createStore } from 'solid-js/store';
import { cn } from '@/lib/utils';
import { categoryLabel, formatDateTime, formatQty, formatUZS, kgText, parseKg, UNIT_LABELS } from '../../../shared/format';
import { intRange, money, required } from '../../../shared/validate';
import type { Product } from '../../catalog/catalog.types';
import { useTerms } from '../../../solid/shared/industry';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Button, Field, FormStep, MoneyInput, MoreFields, NumberStepper, Segmented, Sheet, SheetActions, Switch, formRow, lineLabel, lineRow, lineStack, lineValue, useAction, useFormError } from '../../../solid/shared/ui';
import { recipeError, recipeTotal, type RecipeLine } from '../recipe';
import BarcodeScanner from './BarcodeScanner.solid';
import RecipeEditor from './RecipeEditor.solid';
import { rpc } from '@/shared/rpc';

/** Вес в кг строкой: пусто — можно, иначе число от 0 до 100 000 кг */
function kgCheck(v: string, msg: string): string | false {
  if (!v.trim()) return false;
  const g = parseKg(v);
  return g === null || g > 100_000_000 ? msg : false;
}

/** Поле с фильтром ввода (только цифры и запятая): значение из состояния, лишний знак не остаётся в поле */
const filtered = (re: RegExp, set: (v: string) => void) => (e: InputEvent & { currentTarget: HTMLInputElement }) => {
  const v = e.currentTarget.value.replace(re, '');
  if (e.currentTarget.value !== v) e.currentTarget.value = v;
  set(v);
};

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

/** Карточка товара (как ProductSheet в ProductSheets.tsx): название · категория · цена · себестоимость · остаток · единица */
export function ProductSheet(props: {
  product: Product | null;
  categories: string[];
  /** Все товары — для выбора продуктов техкарты (живые: цены закупки продуктов обновляются сами) */
  products?: Product[];
  /** Новый товар по отсканированному коду: штрихкод уже заполнен */
  initialBarcode?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const product = untrack(() => props.product);
  const products = () => props.products ?? [];
  const terms = useTerms()();
  const [f, setF] = createStore<Form>(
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
      : { name: '', category: '', price: null, costPrice: null, stockQty: '', unit: 'pcs', lowStockThreshold: '3', trackStock: !terms.toOrder, barcode: untrack(() => props.initialBarcode ?? ''), ikpu: '', isPinned: false, isActive: true, byWeight: false, forSale: true },
  );
  const initialLines: RecipeLine[] = (product?.recipe?.items ?? []).map((i) => ({ ingredientId: i.ingredientId, qty: String(i.qty) }));
  const [lines, setLines] = createSignal<RecipeLine[]>(initialLines);
  // Где не готовят (магазин, салон), техкарты только мешают: видны, если уже заведены
  const cooks = terms.cooks || initialLines.length > 0 || product?.forSale === false;
  // Техкарта — у блюда на порцию: у сырья и товара на вес её нет
  const recipeAllowed = () => f.forSale && !f.byWeight;
  const hasRecipe = () => recipeAllowed() && lines().length > 0;
  const recipeCost = () => recipeTotal(lines(), products());
  const set = (p: Partial<Form>) => setF(p);
  const [scanBarcode, setScanBarcode] = createSignal(false);
  // Общий каталог группы: цена общая, но бизнес может поставить свою
  const [ownPrice, setOwnPrice] = createSignal(!!product?.ownPrice);
  const inGroup = !!product?.inGroupCatalog;
  const cost = () => (hasRecipe() ? recipeCost() : f.costPrice);
  const margin = () => (f.price && cost() ? f.price - cost()! : null);
  const form = useFormError(() => [
    ['name', required(f.name, 'Укажите название товара')],
    ['price', money(f.price, 'Укажите цену — можно 0', 0)],
    ['stockQty', !product && !hasRecipe() && f.trackStock && (f.byWeight ? kgCheck(f.stockQty, 'Остаток в кг, например 12,5') : intRange(f.stockQty, 0, 100000, 'Остаток — целое число от 0', { optional: true }))],
    ['recipe', hasRecipe() && recipeError(lines())],
    ['lowStockThreshold', !hasRecipe() && f.trackStock && (f.byWeight ? kgCheck(f.lowStockThreshold, 'Порог в кг, например 2') : intRange(f.lowStockThreshold, 0, 100000, 'Порог — целое число от 0', { optional: true }))],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: f.name.trim(),
      category: f.category.trim(),
      price: f.price ?? 0,
      ownPrice: inGroup && ownPrice(),
      // У блюда по техкарте себестоимость считается из продуктов; своего остатка нет
      costPrice: hasRecipe() ? recipeCost() : (f.costPrice ?? 0),
      unit: f.byWeight ? 'kg' : f.unit,
      byWeight: f.byWeight,
      // На вес — граммы
      lowStockThreshold: f.byWeight ? (parseKg(f.lowStockThreshold) ?? 0) : Number(f.lowStockThreshold) || 0,
      trackStock: hasRecipe() ? false : f.trackStock,
      forSale: f.forSale,
      barcode: f.barcode.trim(),
      ikpu: f.ikpu.trim(),
      isPinned: f.isPinned,
      isActive: f.isActive,
      sortOrder: product?.sortOrder ?? 0,
      stockQty: product || hasRecipe() ? undefined : f.byWeight ? (parseKg(f.stockQty) ?? 0) : Number(f.stockQty) || 0,
    };
    const items = recipeAllowed() ? lines().map((l) => ({ ingredientId: l.ingredientId, qty: Number(l.qty) })) : [];
    const recipeChanged = JSON.stringify(items) !== JSON.stringify(initialLines.map((l) => ({ ingredientId: l.ingredientId, qty: Number(l.qty) })));
    const r = await run(
      async () => {
        const saved = await rpc.products.save({ ...body, id: product?.id });
        const id = product?.id ?? saved.id;
        if (id && recipeChanged) await rpc.products.saveRecipe({ id, items });
        return saved;
      },
      { success: product ? 'Товар сохранён' : 'Товар добавлен', onError: form.handle },
    );
    if (r) props.onDone();
  }

  return (
    <>
      <Sheet
        title={product ? 'Редактировать товар' : 'Новый товар'}
        onClose={props.onClose}
        locked={pending()}
        footer={<SheetActions onCancel={props.onClose} primaryText={product ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}
      >
        <FormStep n={1} title="Товар и цена">
          <Field label="Название *" error={form.of('name')}>
            <Input type="text" value={f.name} maxLength={60} placeholder="Coca-Cola 0.5" onInput={(e) => set({ name: e.currentTarget.value })} />
          </Field>
          <Field label="Категория" hint="Без категории — если пусто">
            <Input type="text" list="product-categories" value={f.category} maxLength={40} placeholder="Напитки" onInput={(e) => set({ category: e.currentTarget.value })} />
            <datalist id="product-categories">
              <For each={props.categories.filter(Boolean)}>{(c) => <option value={c}>{categoryLabel(c)}</option>}</For>
            </datalist>
          </Field>
          <Switch
            checked={f.byWeight}
            onChange={(byWeight) => set({ byWeight, unit: byWeight ? 'kg' : f.unit === 'kg' ? 'kg' : f.unit })}
            label="Продаётся на вес"
            description="Цена за килограмм, на кассе вводят вес. Фрукты, мясо, сыр, конфеты"
          />
          <Show when={cooks}>
            <Switch
              checked={!f.forSale}
              onChange={(raw) => set({ forSale: !raw, trackStock: raw ? true : f.trackStock })}
              label="Сырьё для техкарт"
              description="Рис, мясо, мука: принимают и списывают на складе, продают только в блюдах"
            />
          </Show>
          <Show when={inGroup}>
            <Switch
              checked={ownPrice()}
              onChange={(on) => {
                setOwnPrice(on);
                // Вернулись к цене группы — подставляем её
                if (!on && product?.groupPrice != null) set({ price: product.groupPrice });
              }}
              label="Своя цена в этом бизнесе"
              description="Товар из общего каталога группы: название, штрихкод и ИКПУ общие, остаток — свой"
            />
          </Show>
          <div class={formRow}>
            <Field
              label={f.byWeight ? 'Цена за кг *' : 'Цена *'}
              error={form.of('price')}
              hint={inGroup ? (ownPrice() ? `Своя цена здесь · в группе ${formatUZS(product?.groupPrice ?? 0)}` : 'Цена группы — изменится во всех её бизнесах') : undefined}
            >
              <MoneyInput value={f.price} onChange={(price) => set({ price })} />
            </Field>
            <Show
              when={hasRecipe()}
              fallback={
                <Field label={f.byWeight ? 'Себестоимость за кг' : 'Себестоимость'} hint={margin() !== null ? `маржа ${formatUZS(margin()!)}` : undefined} error={form.of('costPrice')}>
                  <MoneyInput value={f.costPrice} onChange={(costPrice) => set({ costPrice })} />
                </Field>
              }
            >
              <Field label="Себестоимость" hint={margin() !== null ? `из техкарты · маржа ${formatUZS(margin()!)}` : 'из техкарты'}>
                <Input type="text" value={formatUZS(recipeCost())} readOnly />
              </Field>
            </Show>
          </div>
        </FormStep>

        <FormStep n={2} title="Остаток">
          <Show when={!hasRecipe()} fallback={<p class="text-[14px] text-muted-foreground">Своего остатка у блюда нет: продажа списывает продукты по техкарте.</p>}>
            <Switch checked={!f.trackStock} onChange={(v) => set({ trackStock: !v })} label="Не списывать остаток" description={terms.toOrder ? 'Блюда готовят на заказ — считать нечего. Напитки в бутылках и готовое лучше считать: выключите' : 'Для услуг и всего, что не считаете поштучно: доставка, упаковка, аренда'} />
            <div class={formRow}>
              <Show
                when={!product}
                fallback={
                  <Field label="Остаток" hint={f.byWeight !== !!product!.byWeight ? 'Пересчитается в новые единицы при сохранении' : 'Меняется приходом / инвентаризацией'}>
                    <Input type="text" value={formatQty(props.product!.stockQty, props.product!)} readOnly />
                  </Field>
                }
              >
                <Field label={f.byWeight ? 'Остаток, кг' : 'Остаток'} hint={f.trackStock && !f.stockQty ? 'Пусто — ноль: продать нельзя, пока не оформите приход' : undefined} error={form.of('stockQty')}>
                  <Show
                    when={f.byWeight}
                    fallback={<NumberStepper value={f.stockQty} onChange={(stockQty) => set({ stockQty })} min={0} max={100000} suffix={UNIT_LABELS[f.unit]} disabled={!f.trackStock} label="Остаток" />}
                  >
                    <Input type="text" inputmode="decimal" value={f.stockQty} placeholder="0" disabled={!f.trackStock} onInput={filtered(/[^\d.,]/g, (stockQty) => set({ stockQty }))} />
                  </Show>
                </Field>
              </Show>
              <Show
                when={f.byWeight}
                fallback={
                  <Field label="Единица">
                    <NativeSelect value={f.unit} onChange={(e) => set({ unit: e.currentTarget.value as Product['unit'] })}>
                      <option value="pcs">шт</option>
                      <option value="l">л</option>
                      <option value="kg">кг</option>
                      <option value="portion">порция</option>
                    </NativeSelect>
                  </Field>
                }
              >
                <Field label="Единица">
                  <Input type="text" value="кг (на вес)" readOnly />
                </Field>
              </Show>
            </div>
            <Field label={f.byWeight ? 'Порог «мало на складе», кг' : 'Порог «мало на складе»'} error={form.of('lowStockThreshold')}>
              <Show
                when={f.byWeight}
                fallback={<NumberStepper value={f.lowStockThreshold} onChange={(lowStockThreshold) => set({ lowStockThreshold })} min={0} max={100000} suffix={UNIT_LABELS[f.unit]} disabled={!f.trackStock} label="Порог «мало на складе»" />}
              >
                <Input type="text" inputmode="decimal" value={f.lowStockThreshold} disabled={!f.trackStock} onInput={filtered(/[^\d.,]/g, (lowStockThreshold) => set({ lowStockThreshold }))} />
              </Show>
            </Field>
          </Show>
        </FormStep>

        <Show when={cooks && recipeAllowed()}>
          <MoreFields
            label="Техкарта — из чего готовят"
            summary={lines().length ? `${lines().length} прод. · себестоимость ${formatUZS(recipeCost())}` : 'для блюд: продажа спишет продукты со склада'}
            defaultOpen={lines().length > 0}
          >
            <p class="text-[13px] text-muted-foreground">Сколько продуктов уходит на одну порцию. Весовые — в граммах.</p>
            <RecipeEditor lines={lines()} onChange={setLines} products={products()} selfId={product?.id} />
            <Show when={form.of('recipe')}>
              <div class="text-[13px] text-destructive">{form.of('recipe')}</div>
            </Show>
          </MoreFields>
        </Show>

        <MoreFields label="Дополнительно" summary="штрихкод, быстрая продажа, показ в продаже" defaultOpen={!!f.barcode || f.isPinned || !f.isActive}>
          <Field
            label="Штрихкод / быстрый код"
            error={form.of('barcode')}
            hint={f.byWeight ? 'Для этикеток с весов: первые 7 цифр штрихкода этикетки (например 2200123) — касса сама возьмёт товар и вес' : undefined}
          >
            <div class="flex gap-2">
              <Input type="text" inputmode="numeric" value={f.barcode} maxLength={40} placeholder="Необязательно" onInput={(e) => set({ barcode: e.currentTarget.value })} class="min-w-0 flex-1" />
              <Button tone="secondary" icon="scan" onClick={() => setScanBarcode(true)} aria-label="Сканировать штрихкод камерой" />
            </div>
          </Field>
          <Field label="ИКПУ" hint="Для будущего фискального чека. До 17 цифр, можно заполнить заранее" error={form.of('ikpu')}>
            <Input value={f.ikpu} inputmode="numeric" maxLength={17} placeholder="Необязательно" onInput={filtered(/\D/g, (ikpu) => set({ ikpu }))} />
          </Field>
          <Switch checked={f.isPinned} onChange={(isPinned) => set({ isPinned })} label="Закрепить в быстрой продаже" description="Всегда на пульте в «Быстрой продаже»" />
          <Switch checked={f.isActive} onChange={(isActive) => set({ isActive })} label="Показывать в продаже" />
        </MoreFields>
      </Sheet>
      <Show when={scanBarcode()}>
        <BarcodeScanner title="Штрихкод товара" onScan={(code) => set({ barcode: code })} onClose={() => setScanBarcode(false)} />
      </Show>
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
  return: 'Возврат',
};

type StockKind = 'in' | 'to_bar' | 'to_warehouse' | 'writeoff' | 'inventory';
type Loc = 'bar' | 'warehouse';

/**
 * Движение товара (как StockSheet в ProductSheets.tsx): ведёт кассир (владелец и админ видят всё в истории и журнале).
 * Без отдельного склада — один остаток «на баре». Со складом: приход — на склад, «В бар» выдаёт со склада,
 * «На склад» возвращает; списать или выдать больше, чем есть, нельзя. Остатки и история — живые: продажа на другой
 * кассе меняет «на баре» и добавляет строку в историю, пока окно открыто.
 */
export function StockSheet(props: { product: Product; separate: boolean; readOnly?: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const p = () => props.product;
  const [kind, setKind] = createSignal<StockKind>(untrack(() => (props.separate ? (props.product.warehouseQty > 0 ? 'to_bar' : 'in') : 'in')));
  const [loc, setLoc] = createSignal<Loc>('bar');
  const [qty, setQty] = createSignal('');
  const [cost, setCost] = createSignal<number | null>(untrack(() => props.product.costPrice || null));
  const [comment, setComment] = createSignal('');
  const productId = untrack(() => props.product.id);
  const moves = createLiveQuery({ fetch: () => rpc.products.moves({ id: productId }).catch(() => [] as Move[]), topics: ['products', 'sales'] });
  // Товар на вес: всё в граммах, на экране — килограммы
  const w = () => !!p().byWeight;
  const unit = () => (w() ? 'кг' : UNIT_LABELS[p().unit]);
  const show = (q: number) => (w() ? kgText(q) : String(q));

  const n = () => (w() ? (parseKg(qty()) ?? 0) : Number(qty()) || 0);
  // Где меняется остаток: приход со складом — на склад; списание и инвентаризация — где выбрали
  const where = (): Loc => (!props.separate ? 'bar' : kind() === 'in' ? 'warehouse' : kind() === 'writeoff' || kind() === 'inventory' ? loc() : 'bar');
  const after = () => {
    let bar = p().stockQty;
    let wh = p().warehouseQty;
    const k = kind();
    const x = n();
    const at = where();
    // Изменение там, где меняется остаток: на баре или на складе
    const d = k === 'in' ? x : k === 'writeoff' ? -x : 0;
    if (at === 'bar') bar += d;
    else wh += d;
    if (k === 'inventory') {
      if (at === 'bar') bar = x;
      else wh = x;
    }
    if (k === 'to_bar') {
      bar += x;
      wh -= x;
    }
    if (k === 'to_warehouse') {
      bar -= x;
      wh += x;
    }
    return { bar, wh };
  };
  const max = () => {
    const k = kind();
    return k === 'to_bar' ? p().warehouseQty : k === 'to_warehouse' ? p().stockQty : k === 'writeoff' ? (where() === 'bar' ? p().stockQty : p().warehouseQty) : w() ? 10_000_000 : 100000;
  };
  const place = () => (kind() === 'to_bar' || (kind() === 'writeoff' && where() === 'warehouse') ? 'на складе' : 'на баре');

  const form = useFormError(() => [
    [
      'qty',
      w()
        ? (parseKg(qty()) === null || (kind() !== 'inventory' && n() <= 0) ? (kind() === 'inventory' ? 'Укажите фактический вес в кг, например 12,5' : 'Укажите вес в кг, например 2,5') : false) ||
          (n() > max() && `Больше нельзя: ${place()} только ${show(max())} ${unit()}`)
        : kind() === 'inventory'
          ? intRange(qty(), 0, 100000, 'Укажите фактический остаток — целое число от 0')
          : intRange(qty(), 1, 100000, 'Укажите количество — целое число больше 0') || (n() > max() && `Больше нельзя: ${place()} только ${max()} ${unit()}`),
    ],
    ['comment', kind() === 'writeoff' && comment().trim().length < 2 && 'Укажите причину списания'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const k = kind();
    const x = n();
    const r = await run(
      () => rpc.products.moveStock({ id: productId, kind: k, qty: x, location: props.separate ? where() : undefined, unitCost: k === 'in' ? (cost() ?? undefined) : undefined, comment: comment().trim() }),
      { success: k === 'to_bar' ? `Выдано в бар: ${show(x)} ${unit()}` : k === 'to_warehouse' ? `Возвращено на склад: ${show(x)} ${unit()}` : 'Остаток обновлён', onError: form.handle },
    );
    if (r) props.onDone();
  }

  const kinds = (): Array<{ value: StockKind; label: string }> =>
    props.separate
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
  const primary = () => ({ in: 'Оприходовать', to_bar: 'Выдать в бар', to_warehouse: 'Вернуть на склад', writeoff: 'Списать', inventory: 'Сохранить остаток' })[kind()];

  return (
    <Sheet
      title={p().name}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <Show when={!props.readOnly} fallback={<SheetActions onCancel={props.onClose} cancelText="Закрыть" />}>
          <SheetActions onCancel={props.onClose} primaryText={primary()} tone={kind() === 'writeoff' ? 'danger' : 'primary'} onPrimary={submit} loading={pending()} />
        </Show>
      }
    >
      <div class={cn('grid gap-2', props.separate ? 'grid-cols-2' : 'grid-cols-1')}>
        <div class="rounded-md bg-surface-2 px-3 py-2">
          <div class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">На баре</div>
          <b class="font-mono text-[20px] tabular-nums">{show(p().stockQty)}</b> <span class="text-muted-foreground">{unit()}</span>
          <Show when={qty() !== '' && after().bar !== p().stockQty}>
            <div class="text-[13px] text-muted-foreground">станет {show(after().bar)}</div>
          </Show>
        </div>
        <Show when={props.separate}>
          <div class="rounded-md bg-surface-2 px-3 py-2">
            <div class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">На складе</div>
            <b class="font-mono text-[20px] tabular-nums">{show(p().warehouseQty)}</b> <span class="text-muted-foreground">{unit()}</span>
            <Show when={qty() !== '' && after().wh !== p().warehouseQty}>
              <div class="text-[13px] text-muted-foreground">станет {show(after().wh)}</div>
            </Show>
          </div>
        </Show>
      </div>
      <Show
        when={!props.readOnly}
        fallback={<div class="text-[14px] text-muted-foreground">Только просмотр: приход, списание и пересчёт делают администратор и кассиры. Ниже — вся история движения товара.</div>}
      >
        <Segmented
          block
          value={kind()}
          onChange={(k) => {
            setKind(k);
            setQty('');
          }}
          options={kinds()}
        />
        <Show when={props.separate && (kind() === 'writeoff' || kind() === 'inventory')}>
          <Field label="Где">
            <Segmented
              block
              value={loc()}
              onChange={setLoc}
              options={[
                { value: 'bar', label: 'На баре' },
                { value: 'warehouse', label: 'На складе' },
              ]}
            />
          </Field>
        </Show>
        <Field
          label={kind() === 'inventory' ? 'Сколько по факту *' : 'Количество *'}
          error={form.of('qty')}
          hint={kind() === 'in' && props.separate ? 'Приход идёт на склад; на бар — кнопкой «В бар»' : kind() === 'inventory' ? 'Пересчитали руками — впишите, сколько есть на самом деле' : undefined}
        >
          <Show
            when={w()}
            fallback={
              <NumberStepper
                value={qty()}
                onChange={setQty}
                min={kind() === 'inventory' ? 0 : 1}
                max={Math.max(kind() === 'inventory' ? 0 : 1, Math.min(100000, max()))}
                suffix={unit()}
                label="Количество"
              />
            }
          >
            <Input type="text" inputmode="decimal" value={qty()} placeholder="кг, например 2,5" onInput={filtered(/[^\d.,]/g, setQty)} />
          </Show>
        </Field>
        <Show when={kind() === 'in'}>
          <Field label={w() ? 'Закупочная цена за кг' : 'Закупочная цена за единицу'} hint="Обновит себестоимость товара">
            <MoneyInput value={cost()} onChange={setCost} />
          </Field>
        </Show>
        <Field label={kind() === 'writeoff' ? 'Причина *' : 'Комментарий'} error={form.of('comment')}>
          <Input type="text" value={comment()} maxLength={200} placeholder={kind() === 'writeoff' ? 'Просрочка, бой…' : 'Необязательно'} onInput={(e) => setComment(e.currentTarget.value)} />
        </Field>
      </Show>
      <Show when={(moves.data() ?? []).length > 0}>
        <div>
          <b>История</b>
          <div class={cn(lineStack, 'mt-3')}>
            <For each={(moves.data() ?? []).slice(0, 30)}>
              {(m) => (
                <div {...lineRow()}>
                  <span class={lineLabel}>
                    <span>
                      {MOVE_LABELS[m.kind] ?? m.kind}
                      {props.separate ? ` · ${m.location === 'bar' ? 'бар' : 'склад'}` : ''}
                      {m.comment ? ` · ${m.comment}` : ''}
                      <small style={{ display: 'block' }}>
                        {formatDateTime(m.createdAt)}
                        {m.createdBy ? ` · ${m.createdBy}` : ''}
                      </small>
                    </span>
                  </span>
                  <span class={cn(lineValue, m.qtyDelta > 0 ? 'text-money-in print:text-black' : m.qtyDelta < 0 ? 'text-money-out print:text-black' : '')}>
                    {m.qtyDelta > 0 ? '+' : ''}
                    {w() ? `${kgText(m.qtyDelta)} кг` : m.qtyDelta}
                  </span>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </Sheet>
  );
}
