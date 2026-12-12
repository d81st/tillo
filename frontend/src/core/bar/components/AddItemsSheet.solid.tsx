/** @jsxImportSource solid-js */
import { createMemo, createSignal, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { useNavigate } from '../../../solid/shared/router';
import { Button, EmptyState, Sheet, SheetActions, Skeleton, useAction } from '../../../solid/shared/ui';
import type { Product } from '../../catalog/catalog.types';
import { addToCart, cartLines, cartTotal, type Cart } from '../cart.lines';
import ProductBrowser from './ProductBrowser.solid';
import * as barApi from '../bar.api';

/**
 * Добавить товары в чек стола (или визита салона): позиции сразу идут в чек, оплата — при закрытии (как AddItemsSheet.tsx).
 * Остатки живые (темы products и sales): товар, проданный на другой кассе, становится недоступным здесь сразу.
 */
export default function AddItemsSheet(props: {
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
  const q = createLiveQuery({ fetch: () => barApi.listProducts<Product[]>(), topics: ['products', 'sales'] });
  const products = createMemo(() => (q.data() ? q.data()!.filter((x) => x.isActive && x.forSale !== false && !x.byWeight) : q.error() ? [] : null));
  const [cart, setCart] = createSignal<Cart>({});
  const lines = () => (products() ? cartLines(cart(), products()!) : []);
  const total = () => (products() ? cartTotal(cart(), products()!) : 0);

  async function submit() {
    const r = await run(
      () => barApi.createSale({ ref: props.visitId ? { type: 'visit', id: props.visitId } : { type: 'session', id: props.sessionId }, items: lines().map((l) => ({ productId: l.product.id, qty: l.qty })) }),
      { success: `Добавлено на ${props.stationName}: ${formatUZS(total())}` },
    );
    if (r) props.onDone();
  }

  return (
    <Sheet
      title={props.visitId ? `Товары — ${props.stationName}` : `Бар на ${props.stationName}`}
      onClose={props.onClose}
      locked={pending()}
      wide
      footer={<SheetActions onCancel={props.onClose} primaryText={lines().length ? `Добавить · ${formatUZS(total())}` : 'Выберите товары'} onPrimary={() => void submit()} loading={pending()} disabled={lines().length === 0} />}
    >
      <Show when={products()} fallback={<Skeleton lines={4} />}>
        {(list) => (
          <Show
            when={list().length > 0}
            fallback={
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
            }
          >
            {/* Что уже выбрано — одной строкой; количество меняется прямо на плитках («−» в углу) */}
            <Show when={lines().length > 0}>
              <div class="text-[14px] text-muted-foreground">Выбрано: {lines().map((l) => `${l.product.name} × ${l.qty}`).join(', ')}</div>
            </Show>
            <ProductBrowser
              products={list()}
              cart={cart()}
              onPick={(p) => setCart((c) => (p.trackStock && p.stockQty - (c[p.id] ?? 0) <= 0 ? c : addToCart(c, p)))}
              onMinus={(p) => setCart((c) => addToCart(c, p, -1))}
            />
          </Show>
        )}
      </Show>
    </Sheet>
  );
}
