/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import type { Product } from '../../catalog/catalog.types';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Link } from '../../../solid/shared/Link.solid';
import { useSummaryRefresh } from '../../../solid/shared/summary';
import { buttonVariants } from '../../../solid/components/ui/button.solid';
import { Button, EmptyState, Skeleton, cartBar, productCard, productGrid, productMinus, productName, productPrice, productStock, sectionLink, sectionTitle } from '../../../solid/shared/ui';
import { createBarCart } from '../bar.cart.solid';
import { canAdd } from '../bar.cart.store';
import CheckoutSheet from './CheckoutSheet.solid';
import * as barApi from '../bar.api';

/**
 * Быстрая продажа бара с пульта (как QuickPos.tsx): закреплённые + топ товаров. Часть на Solid внутри пульта на React
 * (мост islandOf). Остатки на плитках живые: продали на другой кассе или приняли приход — цифра меняется сразу
 * (раньше — опрос раз в минуту). Корзина общая с «Баром».
 */
export default function QuickPos(props: { onSold?: () => void }) {
  const { can } = useAuth();
  const refreshSummary = useSummaryRefresh();
  const top = createLiveQuery({ fetch: () => barApi.topProducts<Product[]>(), topics: ['products', 'sales'], pollMs: 60000 });
  const cart = createBarCart();
  const [checkout, setCheckout] = createSignal(false);
  // Товар на вес продают в «Кассе» — там окно ввода веса
  const products = () => (top.data() ?? []).filter((p) => !p.byWeight);

  return (
    <div>
      <div class={sectionTitle}>
        <Icon name="cup" size={20} /> Быстрая продажа
        <span class="flex-1" />
        <Link class={sectionLink} to="/bar">
          Весь бар <Icon name="arrowRight" size={16} />
        </Link>
      </div>
      <Show when={top.data() || !top.loading()} fallback={<Skeleton lines={2} />}>
        <Show
          when={products().length > 0}
          fallback={
            <EmptyState
              icon="box"
              title="Товаров пока нет"
              text="Добавьте товары в разделе «Бар» — здесь появятся самые продаваемые."
              action={
                can('bar.manage') ? (
                  <Link data-slot="button" class={buttonVariants({ variant: 'primary' })} to="/bar">
                    Перейти в Бар
                  </Link>
                ) : undefined
              }
            />
          }
        >
          <div class={productGrid}>
            <For each={products()}>
              {(p) => {
                const inCart = () => cart.qty()[p.id] ?? 0;
                return (
                  <div class="relative">
                    <button type="button" class={productCard(inCart() > 0)} style={{ width: '100%' }} disabled={!can('bar.sell') || !canAdd(p, inCart())} onClick={() => cart.add(p)}>
                      <span class={productName}>{p.name}</span>
                      <Show when={p.trackStock}>
                        <span class={productStock(p.outOfStock ? 'out' : p.lowStock ? 'low' : '')}>{p.outOfStock ? 'нет в наличии' : `остаток ${p.stockQty}`}</span>
                      </Show>
                      <span class={productPrice}>{formatUZS(p.price)}</span>
                    </button>
                    <Show when={inCart() > 0}>
                      <span class={productMinus}>
                        <button type="button" onClick={() => cart.add(p, -1)} aria-label={`Убрать одну «${p.name}»`}>
                          <Icon name="minus" size={20} />
                        </button>
                        <b aria-label={`В корзине: ${inCart()}`}>{inCart()}</b>
                      </span>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={cart.count() > 0}>
        <div class={cartBar}>
          <Button tone="primary" onClick={() => setCheckout(true)}>
            <span>Корзина · {cart.count()} шт</span>
            <b>{formatUZS(cart.total())}</b>
          </Button>
        </div>
      </Show>
      <Show when={checkout()}>
        <CheckoutSheet
          cart={cart}
          onClose={() => setCheckout(false)}
          onDone={() => {
            setCheckout(false);
            void refreshSummary();
            props.onSold?.();
          }}
        />
      </Show>
    </div>
  );
}
