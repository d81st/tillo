import { useMemo, useState, type ReactNode } from 'react';
import { categoryLabel, formatUZS, UNIT_LABELS } from '../shared/format';
import { Icon } from '../shared/icons';
import { Chips } from '../shared/ui';
import type { Product } from '../shared/types';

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
  renderExtra,
  lowFilter,
  initialQuery = '',
}: {
  initialQuery?: string;
  products: Product[];
  cart?: Cart;
  onPick: (p: Product) => void;
  renderExtra?: (p: Product) => ReactNode;
  lowFilter?: boolean;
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
    <div className="stack">
      <div className="search">
        <Icon name="search" size={16} />
        <input type="search" value={q} placeholder="Поиск товара" onChange={(e) => setQ(e.target.value)} />
      </div>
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
        <div className="muted" style={{ padding: '12px 0' }}>
          Ничего не найдено
        </div>
      ) : (
        <div className="product-grid">
          {shown.map((p) => {
            const inCart = cart?.[p.id] ?? 0;
            const blocked = p.trackStock && p.stockQty - inCart <= 0 && !!cart;
            return (
              <div key={p.id} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`product ${inCart ? 'is-in-cart' : ''}`}
                  style={{ width: '100%' }}
                  onClick={() => onPick(p)}
                  disabled={blocked && !renderExtra}
                >
                  <span className="product-name">{p.name}</span>
                  {p.trackStock && (
                    <span className={`product-stock ${p.outOfStock ? 'out' : p.lowStock ? 'low' : ''}`}>
                      {p.outOfStock ? 'нет в наличии' : `остаток ${p.stockQty} ${UNIT_LABELS[p.unit] ?? ''}`}
                    </span>
                  )}
                  {!p.isActive && <span className="product-stock">скрыт</span>}
                  <span className="product-price">{formatUZS(p.price)}</span>
                  {inCart > 0 && <span className="product-qty">{inCart}</span>}
                </button>
                {renderExtra && <div className="product-more">{renderExtra(p)}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
