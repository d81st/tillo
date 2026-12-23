import { createMemo, createSignal, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { useTerms } from '../../../solid/shared/industry';
import { useNavigate } from '../../../solid/shared/router';
import { Button, EmptyState, Sheet, SheetActions, Skeleton, useAction } from '../../../solid/shared/ui';
import { addToCart, cartLines, cartTotal, type Cart } from '../cart.lines';
import ProductBrowser from './ProductBrowser.solid';
import { rpc } from '@/shared/rpc';
import { productsList } from '../bar.data';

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
  const terms = useTerms();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const q = createLiveQuery(productsList);
  const products = createMemo(() => (q.data() ? q.data()!.filter((x) => x.isActive && x.forSale !== false && !x.byWeight) : q.error() ? [] : null));
  const [cart, setCart] = createSignal<Cart>({});
  const lines = () => (products() ? cartLines(cart(), products()!) : []);
  const total = () => (products() ? cartTotal(cart(), products()!) : 0);

  async function submit() {
    const r = await run(
      () => rpc.sales.create({ ref: props.visitId ? { type: 'visit', id: props.visitId } : { type: 'session', id: props.sessionId! }, items: lines().map((l) => ({ productId: l.product.id, qty: l.qty })) }),
      { success: `Добавлено на ${props.stationName}: ${formatUZS(total())}` },
    );
    if (r) props.onDone();
  }

  return (
    <Sheet
      title={props.visitId ? `Товары — ${props.stationName}` : `${terms().bar} на ${props.stationName}`}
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
                text={`Сначала добавьте товары в разделе «${terms().bar}».`}
                action={
                  can('bar.manage') ? (
                    <Button tone="primary" icon="plus" onClick={() => navigate('/bar')}>
                      Открыть «{terms().bar}»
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
