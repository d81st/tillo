/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { categoryLabel, formatQty, formatUZS, kgText } from '../../../shared/format';
import { Icon } from '../../../solid/shared/icons.solid';
import { Chips, SearchBox, productCard, productGrid, productMinus, productName, productPrice, productQty, productStock } from '../../../solid/shared/ui';
import type { Product } from '../../catalog/catalog.types';
import type { Cart } from '../cart.lines';

/**
 * Поиск + «таблетки» категорий + сетка товаров с ценой и остатком (как ProductBrowser.tsx). Плитки — по товару:
 * нажатие меняет только число на плитке, остальные не перерисовываются.
 */
export default function ProductBrowser(props: {
  initialQuery?: string;
  products: Product[];
  cart?: Cart;
  onPick: (p: Product) => void;
  /** «−» прямо на плитке: убрать одну штуку без захода в корзину */
  onMinus?: (p: Product) => void;
  renderExtra?: (p: Product) => JSX.Element;
  lowFilter?: boolean;
  /** Склад отдельно от бара: на плитке «на баре N · склад M» */
  separate?: boolean;
  /** Enter в поиске (сканер штрихкодов печатает код и Enter): true — обработано, поиск очищается */
  onEnter?: (q: string) => boolean;
}) {
  const [q, setQ] = createSignal(props.initialQuery ?? '');
  const [cat, setCat] = createSignal<string>('__all');
  const categories = createMemo(() => [...new Set(props.products.map((p) => p.category))].sort());
  const lowCount = () => props.products.filter((p) => p.lowStock).length;
  const shown = createMemo(() =>
    props.products.filter((p) => {
      const c = cat();
      if (c === '__low' && !p.lowStock) return false;
      if (c !== '__all' && c !== '__low' && p.category !== c) return false;
      const s = q().trim().toLowerCase();
      if (s) return p.name.toLowerCase().includes(s) || (!!p.barcode && p.barcode.includes(s));
      return true;
    }),
  );

  return (
    <div class="flex flex-col gap-2.5">
      <SearchBox
        type="search"
        value={q()}
        placeholder={props.onEnter ? 'Поиск товара или штрихкод' : 'Поиск товара'}
        onInput={(e) => setQ(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && props.onEnter && q().trim() && props.onEnter(q().trim())) {
            e.preventDefault();
            setQ('');
          }
        }}
      />
      <Show when={categories().length > 1 || (props.lowFilter && lowCount() > 0)}>
        <Chips
          scroll
          options={[
            { value: '__all', label: 'Все' },
            ...(props.lowFilter && lowCount() > 0 ? [{ value: '__low', label: `На исходе (${lowCount()})`, tone: 'warning' as const }] : []),
            ...categories().map((c) => ({ value: c, label: categoryLabel(c) })),
          ]}
          value={cat()}
          onChange={setCat}
        />
      </Show>
      <Show
        when={shown().length > 0}
        fallback={
          <div class="text-muted-foreground" style={{ padding: '12px 0' }}>
            Ничего не найдено
          </div>
        }
      >
        <div class={productGrid}>
          <For each={shown()}>
            {(p) => {
              const inCart = () => props.cart?.[p.id] ?? 0;
              const blocked = () => p.trackStock && p.stockQty - inCart() <= 0 && !!props.cart;
              const unit = () => (p.byWeight ? <small class="text-[0.7em] font-semibold text-muted-foreground">/кг</small> : null);
              return (
                <div style={{ position: 'relative' }}>
                  <button type="button" class={productCard(inCart() > 0)} style={{ width: '100%' }} onClick={() => props.onPick(p)} disabled={blocked() && !props.renderExtra}>
                    <span class={productName}>{p.name}</span>
                    <Show when={p.recipe}>
                      <span class={productStock()}>по техкарте · {p.recipe!.items.length} прод.</span>
                    </Show>
                    <Show when={p.trackStock}>
                      <span class={productStock(p.outOfStock ? 'out' : p.lowStock ? 'low' : '')}>
                        {props.separate
                          ? `${p.outOfStock ? 'нет на баре' : `на баре ${formatQty(p.stockQty, p, { unit: !!p.byWeight })}`} · склад ${formatQty(p.warehouseQty, p, { unit: !!p.byWeight })}`
                          : p.outOfStock
                            ? 'нет в наличии'
                            : `остаток ${formatQty(p.stockQty, p)}`}
                      </span>
                    </Show>
                    <Show when={!p.isActive}>
                      <span class={productStock()}>скрыт</span>
                    </Show>
                    <Show
                      when={p.forSale === false}
                      fallback={
                        <span class={productPrice}>
                          {formatUZS(p.price)}
                          {unit()}
                        </span>
                      }
                    >
                      <span class={productPrice}>
                        <small class="text-[0.7em] font-semibold text-muted-foreground">сырьё · закупка </small>
                        {formatUZS(p.costPrice)}
                        {unit()}
                      </span>
                    </Show>
                    <Show when={inCart() > 0 && !props.onMinus}>
                      <span class={productQty}>{p.byWeight ? kgText(inCart()) : inCart()}</span>
                    </Show>
                  </button>
                  <Show when={inCart() > 0 && props.onMinus}>
                    <span class={productMinus}>
                      <button type="button" onClick={() => props.onMinus!(p)} aria-label={p.byWeight ? `Убрать «${p.name}» из корзины` : `Убрать одну «${p.name}»`}>
                        <Icon name={p.byWeight ? 'close' : 'minus'} size={20} />
                      </button>
                      <b aria-label={`В корзине: ${p.byWeight ? `${kgText(inCart())} кг` : inCart()}`}>{p.byWeight ? `${kgText(inCart())} кг` : inCart()}</b>
                    </span>
                  </Show>
                  <Show when={props.renderExtra}>
                    <div class="absolute top-0.5 right-0.5">{props.renderExtra!(p)}</div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}
