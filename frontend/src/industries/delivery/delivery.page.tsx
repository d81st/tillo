import { cn } from '@/lib/utils';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatPhone, formatUZS } from '../../shared/format';
import { Badge, Button, EmptyState, ErrorState, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction } from '../../shared/ui';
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

/** Курьер видит заказы магазина с адресом. Каталог и оплата остаются у магазина. */
export default function DeliveryPage() {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const orders = usePolling(() => deliveryApi.listOrders<ShopOrder[]>(), 10000);
  const advance = (id: number) => run(() => deliveryApi.advanceOrder(id, {}), { success: 'Статус обновлён' }).then(() => orders.refresh());

  return (
    <div>
      <Toolbar updatedAt={orders.updatedAt} onRefresh={orders.refresh} loading={orders.loading} />
      {orders.error && <ErrorState message={orders.error} onRetry={orders.refresh} />}
      {!orders.loading && !orders.data?.length && <EmptyState icon="truck" title="Доставлять нечего" text="Заказ с адресом появится здесь, когда его соберут в магазине." />}
      <div className={cn(cardList, cardListCols)}>
        {(orders.data ?? []).map((o) => (
          <article key={o.id} {...cardItem()}>
            <div className={itemMain}>
              <div className={itemTitle}>#{o.id} {o.customerName || formatPhone(o.phone) || 'Без имени'}</div>
              <div className={itemSub}>{o.address}</div>
              {/* Курьеру — позвонить клиенту одним нажатием */}
              {o.phone && <a className="text-[13px] text-primary tabular-nums" href={`tel:${o.phone}`}>{formatPhone(o.phone)}</a>}
              <div className={itemSub}>{o.items.map((i) => `${i.name} × ${i.qty}`).join(', ')}</div>
            </div>
            <div className="flex flex-col items-end gap-2">
              <b className="tabular-nums">{formatUZS(o.total)}</b>
              {o.status !== 'paid' && <Badge tone="warning">Сначала оплата</Badge>}
              {/* Где оплатить — чтобы курьер или кассир не искал: заказ оплачивают на странице «Магазин» */}
              {o.status !== 'paid' && <span className="text-right text-[12px] text-muted-foreground">оплата — в разделе «Магазин»</span>}
              {o.status === 'paid' && o.deliveryStatus !== 'out' && <Badge tone="info">Готов</Badge>}
              {o.deliveryStatus === 'out' && <Badge tone="accent">В пути</Badge>}
              {o.status === 'paid' && can('delivery.manage') && (
                <Button size="sm" tone="primary" disabled={pending} onClick={() => advance(o.id)}>
                  {o.deliveryStatus === 'out' ? 'Вручили' : 'У курьера'}
                </Button>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
