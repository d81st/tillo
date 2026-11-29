import { useState } from 'react';
import { canAdd, useBarCart } from '../bar.cart';
import { Link } from 'react-router-dom';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatUZS } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { useSummary } from '../../../shared/summary';
import { Button, EmptyState, Skeleton, cartBar, productCard, productGrid, productMinus, productName, productPrice, productStock, sectionTitle, sectionLink } from '../../../shared/ui';
import type { Product } from '../../catalog';
import type { Station } from '../../../industries/club/stations';
import { CheckoutSheet } from '../../../industries/club/stations';
import { buttonVariants } from '@/components/ui/button';
import * as barApi from '../bar.api';

/** Быстрая продажа бара с пульта: закреплённые + топ товаров */
export default function QuickPos({ stations, onSold }: { stations: Station[]; onSold: () => void }) {
  const { can } = useAuth();
  const { refresh } = useSummary();
  const top = usePolling(() => barApi.topProducts<Product[]>(), 60000);
  const cart = useBarCart();
  const [checkout, setCheckout] = useState(false);
  // Товар на вес продают в «Кассе» — там окно ввода веса
  const products = (top.data ?? []).filter((p) => !p.byWeight);
  const { count } = cart;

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
          {products.map((p) => {
            const inCart = cart.qty[p.id] ?? 0;
            return (
              <div key={p.id} className="relative">
                <button
                  type="button"
                  className={productCard(inCart > 0)}
                  style={{ width: '100%' }}
                  disabled={!can('bar.sell') || !canAdd(p, inCart)}
                  onClick={() => cart.add(p)}
                >
                  <span className={productName}>{p.name}</span>
                  {p.trackStock && <span className={productStock(p.outOfStock ? 'out' : p.lowStock ? 'low' : '')}>{p.outOfStock ? 'нет в наличии' : `остаток ${p.stockQty}`}</span>}
                  <span className={productPrice}>{formatUZS(p.price)}</span>
                </button>
                {inCart > 0 && (
                  <span className={productMinus}>
                    <button type="button" onClick={() => cart.add(p, -1)} aria-label={`Убрать одну «${p.name}»`}>
                      <Icon name="minus" size={20} />
                    </button>
                    <b aria-label={`В корзине: ${inCart}`}>{inCart}</b>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
      {count > 0 && (
        <div className={cartBar}>
          <Button tone="primary" onClick={() => setCheckout(true)}>
            <span>Корзина · {count} шт</span>
            <b>{formatUZS(cart.total)}</b>
          </Button>
        </div>
      )}
      {checkout && (
        <CheckoutSheet
          stations={stations}
          onClose={() => setCheckout(false)}
          onDone={() => {
            setCheckout(false);
            top.refresh();
            refresh();
            onSold();
          }}
        />
      )}
    </div>
  );
}
