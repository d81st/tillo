import { useMemo, useState, type ReactNode } from 'react';
import { categoryLabel, formatQty, formatUZS, kgText } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Chips, SearchBox, productCard, productGrid, productMinus, productName, productPrice, productQty, productStock } from '../../../shared/ui';
import type { Product } from '../../catalog';

export type Cart = Record<number, number>;

export function cartLines(cart: Cart, products: Product[]) {
  return Object.entries(cart)
    .map(([id, qty]) => ({ product: products.find((p) => p.id === Number(id))!, qty }))
    .filter((l) => l.product && l.qty > 0);
}

export function cartTotal(cart: Cart, products: Product[]) {
  return cartLines(cart, products).reduce((s, l) => s + l.product.price * l.qty, 0);
}

export function addToCart(cart: Cart, p: Product, delta = 1): Cart {
  const next = { ...cart };
  const q = (next[p.id] ?? 0) + delta;
  if (q <= 0) delete next[p.id];
  else next[p.id] = Math.min(q, 99);
  return next;
}

/** Поиск + чипсы категорий + сетка товаров с ценой и остатком */
export default function ProductBrowser({
  products,
  cart,
  onPick,
  onMinus,
  renderExtra,
  lowFilter,
  separate,
  initialQuery = '',
  onEnter,
}: {
  initialQuery?: string;
  products: Product[];
  cart?: Cart;
  onPick: (p: Product) => void;
  /** «−» прямо на плитке: убрать одну штуку без захода в корзину */
  onMinus?: (p: Product) => void;
  renderExtra?: (p: Product) => ReactNode;
  lowFilter?: boolean;
  /** Склад отдельно от бара: на плитке «на баре N · склад M» */
  separate?: boolean;
  /** Enter в поиске (сканер штрихкодов печатает код и Enter): true — обработано, поиск очищается */
  onEnter?: (q: string) => boolean;
}) {
  const [q, setQ] = useState(initialQuery);
  const [cat, setCat] = useState<string>('__all');
  const categories = useMemo(() => [...new Set(products.map((p) => p.category))].sort(), [products]);
  const lowCount = products.filter((p) => p.lowStock).length;

  const shown = products.filter((p) => {
    if (cat === '__low' && !p.lowStock) return false;
    if (cat !== '__all' && cat !== '__low' && p.category !== cat) return false;
    if (q.trim()) {
      const s = q.trim().toLowerCase();
      return p.name.toLowerCase().includes(s) || (p.barcode && p.barcode.includes(s));
    }
    return true;
  });

  return (
    <div className="flex flex-col gap-2.5">
      <SearchBox
        type="search"
        value={q}
        placeholder={onEnter ? 'Поиск товара или штрихкод' : 'Поиск товара'}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter && q.trim() && onEnter(q.trim())) {
            e.preventDefault();
            setQ('');
          }
        }}
      />
      {(categories.length > 1 || (lowFilter && lowCount > 0)) && (
        <Chips scroll
          options={[
            { value: '__all', label: 'Все' },
            ...(lowFilter && lowCount > 0 ? [{ value: '__low', label: `На исходе (${lowCount})`, tone: 'warning' as const }] : []),
            ...categories.map((c) => ({ value: c, label: categoryLabel(c) })),
          ]}
          value={cat}
          onChange={setCat}
        />
      )}
      {shown.length === 0 ? (
        <div className="text-muted-foreground" style={{ padding: '12px 0' }}>
          Ничего не найдено
        </div>
      ) : (
        <div className={productGrid}>
          {shown.map((p) => {
            const inCart = cart?.[p.id] ?? 0;
            const blocked = p.trackStock && p.stockQty - inCart <= 0 && !!cart;
            return (
              <div key={p.id} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={productCard(inCart > 0)}
                  style={{ width: '100%' }}
                  onClick={() => onPick(p)}
                  disabled={blocked && !renderExtra}
                >
                  <span className={productName}>{p.name}</span>
                  {p.recipe && <span className={productStock()}>по техкарте · {p.recipe.items.length} прод.</span>}
                  {p.trackStock && (
                    <span className={productStock(p.outOfStock ? 'out' : p.lowStock ? 'low' : '')}>
                      {separate
                        ? `${p.outOfStock ? 'нет на баре' : `на баре ${formatQty(p.stockQty, p, { unit: !!p.byWeight })}`} · склад ${formatQty(p.warehouseQty, p, { unit: !!p.byWeight })}`
                        : p.outOfStock
                          ? 'нет в наличии'
                          : `остаток ${formatQty(p.stockQty, p)}`}
                    </span>
                  )}
                  {!p.isActive && <span className={productStock()}>скрыт</span>}
                  {p.forSale === false ? (
                    <span className={productPrice}>
                      <small className="text-[0.7em] font-semibold text-muted-foreground">сырьё · закупка </small>
                      {formatUZS(p.costPrice)}{p.byWeight && <small className="text-[0.7em] font-semibold text-muted-foreground">/кг</small>}
                    </span>
                  ) : (
                    <span className={productPrice}>{formatUZS(p.price)}{p.byWeight && <small className="text-[0.7em] font-semibold text-muted-foreground">/кг</small>}</span>
                  )}
                  {inCart > 0 && !onMinus && <span className={productQty}>{p.byWeight ? kgText(inCart) : inCart}</span>}
                </button>
                {inCart > 0 && onMinus && (
                  <span className={productMinus}>
                    <button type="button" onClick={() => onMinus(p)} aria-label={p.byWeight ? `Убрать «${p.name}» из корзины` : `Убрать одну «${p.name}»`}>
                      <Icon name={p.byWeight ? 'close' : 'minus'} size={20} />
                    </button>
                    <b aria-label={`В корзине: ${p.byWeight ? `${kgText(inCart)} кг` : inCart}`}>{p.byWeight ? `${kgText(inCart)} кг` : inCart}</b>
                  </span>
                )}
                {renderExtra && <div className="absolute top-0.5 right-0.5">{renderExtra(p)}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
