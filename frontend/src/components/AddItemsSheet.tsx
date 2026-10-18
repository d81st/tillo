import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { formatUZS } from '../shared/format';
import { Icon } from '../shared/icons';
import { Button, EmptyState, Sheet, SheetActions, Skeleton, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, cartLine, qtyBox, useAction } from '../shared/ui';
import type { Product } from '../shared/types';
import ProductBrowser, { addToCart, cartLines, cartTotal, type Cart } from './ProductBrowser';

/** Добавить товары в чек стола: позиции сразу идут на сессию, оплата — при закрытии */
export default function AddItemsSheet({
  sessionId,
  stationName,
  onClose,
  onDone,
}: {
  sessionId: number;
  stationName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [cart, setCart] = useState<Cart>({});
  const [step, setStep] = useState<'pick' | 'review'>('pick');

  useEffect(() => {
    api<Product[]>('/api/products')
      .then((p) => setProducts(p.filter((x) => x.isActive)))
      .catch(() => setProducts([]));
  }, []);

  const lines = products ? cartLines(cart, products) : [];
  const total = products ? cartTotal(cart, products) : 0;

  async function submit() {
    const r = await run(
      () =>
        api('/api/sales', {
          method: 'POST',
          body: { sessionId, items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })) },
        }),
      { success: `Добавлено на ${stationName}: ${formatUZS(total)}` },
    );
    if (r) onDone();
  }

  return (
    <Sheet
      title={`Бар на ${stationName}`}
      onClose={onClose}
      locked={pending}
      wide
      footer={
        <SheetActions
          onCancel={step === 'review' ? () => setStep('pick') : onClose}
          cancelText={step === 'review' ? 'Назад' : 'Отмена'}
          primaryText={lines.length ? (step === 'pick' ? `Далее · ${formatUZS(total)}` : `Добавить · ${formatUZS(total)}`) : 'Добавить'}
          onPrimary={step === 'pick' ? () => setStep('review') : submit}
          loading={pending}
          disabled={lines.length === 0}
        />
      }
    >
      {products === null ? (
        <Skeleton lines={4} />
      ) : products.length === 0 ? (
        <EmptyState
          icon="box"
          title="Товаров нет"
          text="Сначала добавьте товары в разделе «Бар»."
          action={
            can('bar.manage') ? (
              <Button tone="primary" icon="plus" onClick={() => navigate('/bar')}>
                Перейти в Бар
              </Button>
            ) : undefined
          }
        />
      ) : step === 'pick' ? (
        <ProductBrowser products={products} cart={cart} onPick={(p) => setCart((c) => addToCart(c, p))} />
      ) : (
        <div className={lineStack}>
          {lines.map((l) => (
            <div className={cartLine} key={l.product.id}>
              <div className="min-w-0 flex-1">
                <div className={itemTitle}>{l.product.name}</div>
                <div className={itemSub}>{formatUZS(l.product.price)} × {l.qty}</div>
              </div>
              <div className={qtyBox}>
                <button type="button" onClick={() => setCart((c) => addToCart(c, l.product, -1))} aria-label="Меньше">
                  <Icon name="minus" size={20} />
                </button>
                <b>{l.qty}</b>
                <button type="button" onClick={() => setCart((c) => addToCart(c, l.product, 1))} aria-label="Больше" disabled={l.product.trackStock && l.qty >= l.product.stockQty}>
                  <Icon name="plus" size={20} />
                </button>
              </div>
            </div>
          ))}
          <div {...lineRow('total')}>
            <span className={lineLabel}>Итого</span>
            <span className={lineValue}>{formatUZS(total)}</span>
          </div>
        </div>
      )}
    </Sheet>
  );
}
