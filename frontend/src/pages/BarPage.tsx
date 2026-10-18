import { useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling } from '../shared/hooks';
import { formatTime, formatUZS, methodLabel } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh, useSummary } from '../shared/summary';
import { Badge, Button, EmptyState, ErrorState, IconButton, Menu, Skeleton, Toolbar, cardItem, cardList, cartBar, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, sectionTitle } from '../shared/ui';
import type { Product, SaleRow, Station } from '../shared/types';
import ProductBrowser, { addToCart, cartLines, cartTotal, type Cart } from '../components/ProductBrowser';
import CheckoutSheet from '../components/CheckoutSheet';
import { ProductSheet, StockSheet } from '../components/ProductSheets';

export default function BarPage() {
  const [params] = useSearchParams();
  const { user, can } = useAuth();
  const { refresh: refreshSummary } = useSummary();
  const confirm = useConfirm();
  const { run } = useAction();
  const products = usePolling(() => api<Product[]>('/api/products'), 30000);
  const sales = usePolling(() => api<SaleRow[]>('/api/sales'), 30000);
  const stations = usePolling(() => api<Station[]>('/api/stations'), 30000);
  const [cart, setCart] = useState<Cart>({});
  const [checkout, setCheckout] = useState(false);
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [stock, setStock] = useState<Product | null>(null);

  const reloadAll = async () => {
    await Promise.all([products.refresh(), sales.refresh(), stations.refresh(), refreshSummary()]);
  };
  usePageRefresh(reloadAll);

  const list = products.data ?? [];
  const sellable = list.filter((p) => p.isActive);
  const seller = can('bar.sell');
  const manager = can('bar.manage');
  const count = cartLines(cart, list).reduce((s, l) => s + l.qty, 0);
  const categories = [...new Set(list.map((p) => p.category))];

  const canDeleteSale = (s: SaleRow) =>
    s.editable && (can('session.void') || (seller && s.createdById === user?.id && Date.now() - new Date(s.createdAt).getTime() <= 5 * 60 * 1000));

  return (
    <div style={{ paddingBottom: count ? 70 : 0 }}>
      <Toolbar updatedAt={products.updatedAt} onRefresh={reloadAll}>
        {manager && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEditing('new')}>
            Товар
          </Button>
        )}
      </Toolbar>
      {products.error && <ErrorState message={products.error} onRetry={products.refresh} />}

      {products.loading && !products.data ? (
        <Skeleton lines={6} />
      ) : list.length === 0 ? (
        <EmptyState
          icon="box"
          title="Товаров нет"
          text={manager ? 'Добавьте первый товар — он появится в продаже и на пульте.' : 'Попросите администратора добавить товары.'}
          action={manager ? <Button tone="primary" icon="plus" onClick={() => setEditing('new')}>Добавить товар</Button> : undefined}
        />
      ) : (
        <ProductBrowser
          initialQuery={params.get('q') ?? ''}
          products={manager ? list : sellable}
          cart={seller ? cart : undefined}
          lowFilter
          onPick={(p) => {
            if (seller && p.isActive) {
              if (p.trackStock && p.stockQty - (cart[p.id] ?? 0) <= 0) return;
              setCart((c) => addToCart(c, p));
            } else if (manager) setEditing(p);
          }}
          renderExtra={
            manager
              ? (p) => (
                  <Menu
                    label={p.name}
                    items={[
                      { label: 'Редактировать', icon: 'edit', onClick: () => setEditing(p) },
                      { label: 'Склад: приход / списание', icon: 'box', onClick: () => setStock(p) },
                      {
                        label: p.isActive ? 'Скрыть из продажи' : 'Удалить',
                        icon: 'trash',
                        danger: true,
                        onClick: async () => {
                          const c = await confirm({ title: `Удалить «${p.name}»?`, message: 'Если товар уже продавался, он будет скрыт, история сохранится.', confirmText: 'Удалить', danger: true });
                          if (!c.ok) return;
                          const r = await run(() => api(`/api/products/${p.id}`, { method: 'DELETE' }), { success: 'Товар удалён' });
                          if (r) products.refresh();
                        },
                      },
                    ]}
                  />
                )
              : undefined
          }
        />
      )}

      <div className={sectionTitle}>
        <Icon name="receipt" size={20} /> Продажи за сегодня
      </div>
      {sales.loading && !sales.data ? (
        <Skeleton lines={3} />
      ) : (sales.data ?? []).length === 0 ? (
        <EmptyState icon="receipt" title="Продаж пока нет" text={seller ? 'Нажмите на товар, чтобы добавить его в корзину.' : undefined} />
      ) : (
        <div className={cardList}>
          {(sales.data ?? []).map((s) => (
            <div {...cardItem()} key={s.id}>
              <div className={itemMain}>
                <div className={itemTitle}>{s.items.map((i) => `${i.name} × ${i.qty}`).join(', ')}</div>
                <div className={itemSub}>
                  {formatTime(s.createdAt)} · {s.createdBy}
                  {s.customerName ? ` · ${s.customerName}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(s.total)}</b>
                {s.paymentMethod ? (
                  <Badge tone={s.paymentMethod === 'debt' ? 'warning' : s.paymentMethod === 'card' ? 'info' : 'success'}>
                    {s.sessionId ? `${s.stationName ?? 'стол'} · ` : ''}
                    {methodLabel(s.paymentMethod)}
                  </Badge>
                ) : (
                  <Badge tone="accent" icon="clock">на {s.stationName ?? 'столе'}</Badge>
                )}
              </div>
              {canDeleteSale(s) && (
                <IconButton
                  icon="trash"
                  label="Удалить продажу"
                  onClick={async () => {
                    const c = await confirm({
                      title: `Удалить продажу на ${formatUZS(s.total)}?`,
                      message: 'Товар вернётся на склад, оплата будет аннулирована.',
                      confirmText: 'Удалить',
                      danger: true,
                      reason: can('session.void') ? { label: 'Причина', required: true } : undefined,
                    });
                    if (!c.ok) return;
                    const r = await run(() => api(`/api/sales/${s.id}`, { method: 'DELETE', body: { reason: c.reason } }), { success: 'Продажа удалена' });
                    if (r) reloadAll();
                  }}
                />
              )}
            </div>
          ))}
        </div>
      )}

      {seller && count > 0 && (
        <div className={cartBar}>
          <Button tone="primary" onClick={() => setCheckout(true)}>
            <span>Корзина · {count} шт</span>
            <b>{formatUZS(cartTotal(cart, list))}</b>
          </Button>
        </div>
      )}

      {checkout && (
        <CheckoutSheet
          cart={cart}
          products={list}
          stations={stations.data ?? []}
          onCart={(c) => {
            setCart(c);
            if (!Object.keys(c).length) setCheckout(false);
          }}
          onClose={() => setCheckout(false)}
          onDone={() => {
            setCheckout(false);
            setCart({});
            reloadAll();
          }}
        />
      )}
      {editing && (
        <ProductSheet
          product={editing === 'new' ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            reloadAll();
          }}
        />
      )}
      {stock && (
        <StockSheet
          product={stock}
          onClose={() => setStock(null)}
          onDone={() => {
            setStock(null);
            reloadAll();
          }}
        />
      )}
    </div>
  );
}
