import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling } from '../shared/hooks';
import { formatUZS } from '../shared/format';
import { Icon } from '../shared/icons';
import { useSummary } from '../shared/summary';
import { Button, EmptyState, Skeleton, cartBar, productCard, productGrid, productName, productPrice, productQty, productStock, sectionTitle, sectionLink } from '../shared/ui';
import type { Product, Station } from '../shared/types';
import CheckoutSheet from './CheckoutSheet';
import { addToCart, cartLines, cartTotal, type Cart } from './ProductBrowser';
import { buttonVariants } from '@/components/ui/button';

/** Быстрая продажа бара с пульта: закреплённые + топ товаров */
export default function QuickPos({ stations, onSold }: { stations: Station[]; onSold: () => void }) {
  const { can } = useAuth();
  const { refresh } = useSummary();
  const top = usePolling(() => api<Product[]>('/api/products/top?limit=8'), 60000);
  const [cart, setCart] = useState<Cart>({});
  const [checkout, setCheckout] = useState(false);
  const products = top.data ?? [];
  const count = cartLines(cart, products).reduce((s, l) => s + l.qty, 0);

  return (
    <div>
      <div className={sectionTitle}>
        <Icon name="cup" size={20} /> Быстрая продажа
        <span className="flex-1" />
        <Link className={sectionLink} to="/bar">
          Весь бар <Icon name="arrowRight" size={16} />
        </Link>
      </div>
      {top.loading && !top.data ? (
        <Skeleton lines={2} />
      ) : products.length === 0 ? (
        <EmptyState
          icon="box"
          title="Товаров пока нет"
          text="Добавьте товары в разделе «Бар» — здесь появятся самые продаваемые."
          action={can('bar.manage') ? <Link data-slot="button" className={buttonVariants({ variant: 'primary' })} to="/bar">Перейти в Бар</Link> : undefined}
        />
      ) : (
        <div className={productGrid}>
          {products.map((p) => (
            <button
              key={p.id}
              type="button"
              className={productCard(!!cart[p.id])}
              disabled={!can('bar.sell') || (p.trackStock && p.stockQty - (cart[p.id] ?? 0) <= 0)}
              onClick={() => setCart((c) => addToCart(c, p))}
            >
              <span className={productName}>{p.name}</span>
              {p.trackStock && <span className={productStock(p.outOfStock ? 'out' : p.lowStock ? 'low' : '')}>{p.outOfStock ? 'нет в наличии' : `остаток ${p.stockQty}`}</span>}
              <span className={productPrice}>{formatUZS(p.price)}</span>
              {cart[p.id] ? <span className={productQty}>{cart[p.id]}</span> : null}
            </button>
          ))}
        </div>
      )}
      {count > 0 && (
        <div className={cartBar}>
          <Button tone="primary" onClick={() => setCheckout(true)}>
            <span>Корзина · {count} шт</span>
            <b>{formatUZS(cartTotal(cart, products))}</b>
          </Button>
        </div>
      )}
      {checkout && (
        <CheckoutSheet
          cart={cart}
          products={products}
          stations={stations}
          onCart={(c) => {
            setCart(c);
            if (!Object.keys(c).length) setCheckout(false);
          }}
          onClose={() => setCheckout(false)}
          onDone={() => {
            setCheckout(false);
            setCart({});
            top.refresh();
            refresh();
            onSold();
          }}
        />
      )}
    </div>
  );
}
