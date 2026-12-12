/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatPhone, formatUZS } from '../../shared/format';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery } from '../../solid/shared/hooks';
import { usePageRefresh } from '../../solid/shared/summary';
import { Badge, Button, EmptyState, ErrorState, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction } from '../../solid/shared/ui';
import * as deliveryApi from './delivery.api';

interface ShopOrder {
  id: number;
  status: 'open' | 'paid' | 'cancelled';
  deliveryStatus: 'ready' | 'out' | 'done' | null;
  customerName: string;
  phone: string;
  address: string;
  total: number;
  items: Array<{ name: string; qty: number }>;
}

/**
 * Курьер видит заказы магазина с адресом. Каталог и оплата остаются у магазина. Живые данные (темы delivery и shop):
 * заказ, собранный или оплаченный в магазине, появляется сам — раньше экран спрашивал сервер раз в 10 секунд;
 * опрос остался только на случай, когда канал живых данных оборвался.
 */
export default function DeliveryPage() {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const orders = createLiveQuery({ fetch: () => deliveryApi.listOrders<ShopOrder[]>(), topics: ['delivery', 'shop'], pollMs: 10000 });
  usePageRefresh(orders.refresh);
  const advance = (id: number) => run(() => deliveryApi.advanceOrder(id, {}), { success: 'Статус обновлён' }).then(() => orders.refresh());

  return (
    <div>
      <Toolbar updatedAt={orders.updatedAt()} onRefresh={orders.refresh} loading={orders.loading()} />
      <Show when={orders.error()}>
        <ErrorState message={orders.error()} onRetry={orders.refresh} />
      </Show>
      <Show when={!orders.loading() && !orders.data()?.length}>
        <EmptyState icon="truck" title="Доставлять нечего" text="Заказ с адресом появится здесь, когда его соберут в магазине." />
      </Show>
      <div class={cn(cardList, cardListCols)}>
        <For each={orders.data() ?? []}>
          {(o) => (
            <article {...cardItem()}>
              <div class={itemMain}>
                <div class={itemTitle}>
                  #{o.id} {o.customerName || formatPhone(o.phone) || 'Без имени'}
                </div>
                <div class={itemSub}>{o.address}</div>
                {/* Курьеру — позвонить клиенту одним нажатием */}
                <Show when={o.phone}>
                  <a class="text-[13px] text-primary tabular-nums" href={`tel:${o.phone}`}>
                    {formatPhone(o.phone)}
                  </a>
                </Show>
                <div class={itemSub}>{o.items.map((i) => `${i.name} × ${i.qty}`).join(', ')}</div>
              </div>
              <div class="flex flex-col items-end gap-2">
                <b class="tabular-nums">{formatUZS(o.total)}</b>
                <Show when={o.status !== 'paid'}>
                  <Badge tone="warning">Сначала оплата</Badge>
                  {/* Где оплатить — чтобы курьер или кассир не искал: заказ оплачивают на странице «Магазин» */}
                  <span class="text-right text-[12px] text-muted-foreground">оплата — в разделе «Магазин»</span>
                </Show>
                <Show when={o.status === 'paid' && o.deliveryStatus !== 'out'}>
                  <Badge tone="info">Готов</Badge>
                </Show>
                <Show when={o.deliveryStatus === 'out'}>
                  <Badge tone="accent">В пути</Badge>
                </Show>
                <Show when={o.status === 'paid' && can('delivery.manage')}>
                  <Button size="sm" tone="primary" disabled={pending()} onClick={() => void advance(o.id)}>
                    {o.deliveryStatus === 'out' ? 'Вручили' : 'У курьера'}
                  </Button>
                </Show>
              </div>
            </article>
          )}
        </For>
      </div>
    </div>
  );
}
