import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatUZS } from '../../../shared/format';
import { Button, EmptyState, Sheet, SheetActions, Skeleton, useAction } from '../../../shared/ui/index';
import type { Product } from '../../../shared/types';
import ProductBrowser, { addToCart, cartLines, cartTotal, type Cart } from './ProductBrowser';

/** Добавить товары в чек стола (или визита салона): позиции сразу идут в чек, оплата — при закрытии */
export default function AddItemsSheet({
  sessionId,
  visitId,
  stationName,
  onClose,
  onDone,
}: {
  sessionId?: number;
  /** Салон: товар в чек визита */
  visitId?: number;
  stationName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [cart, setCart] = useState<Cart>({});

  useEffect(() => {
    api<Product[]>('/api/products')
      .then((p) => setProducts(p.filter((x) => x.isActive && !x.byWeight)))
      .catch(() => setProducts([]));
  }, []);

  const lines = products ? cartLines(cart, products) : [];
  const total = products ? cartTotal(cart, products) : 0;

  async function submit() {
    const r = await run(
      () =>
        api('/api/sales', {
          method: 'POST',
          body: { ...(visitId ? { visitId } : { sessionId }), items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })) },
        }),
      { success: `Добавлено на ${stationName}: ${formatUZS(total)}` },
    );
    if (r) onDone();
  }

  return (
    <Sheet
      title={visitId ? `Товары — ${stationName}` : `Бар на ${stationName}`}
      onClose={onClose}
      locked={pending}
      wide
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={lines.length ? `Добавить · ${formatUZS(total)}` : 'Выберите товары'}
          onPrimary={submit}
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
      ) : (
        <>
          {/* Что уже выбрано — одной строкой; количество меняется прямо на плитках («−» в углу) */}
          {lines.length > 0 && (
            <div className="text-[14px] text-muted-foreground">
              Выбрано: {lines.map((l) => `${l.product.name} × ${l.qty}`).join(', ')}
            </div>
          )}
          <ProductBrowser
            products={products}
            cart={cart}
            onPick={(p) => setCart((c) => (p.trackStock && p.stockQty - (c[p.id] ?? 0) <= 0 ? c : addToCart(c, p)))}
            onMinus={(p) => setCart((c) => addToCart(c, p, -1))}
          />
        </>
      )}
    </Sheet>
  );
}
