import { cn } from '@/lib/utils';
import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatPhone, formatUZS } from '../../shared/format';
import { Badge, Button, EmptyState, ErrorState, Field, Sheet, SheetActions, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction, useConfirm } from '../../shared/ui';
import type { Product } from '../../core/catalog';
import { Input } from '@/components/ui/input';
import { barApi, ShopTools } from '../../core/bar';
import * as shopApi from './shop.api';
import TelegramOrdersSheet from './components/TelegramOrdersSheet';

interface ShopItem {
  id: number;
  productId: number;
  name: string;
  price: number;
  qty: number;
}
interface ShopOrder {
  id: number;
  status: 'open' | 'paid' | 'cancelled';
  fulfillment: 'pickup' | 'delivery';
  deliveryStatus: 'ready' | 'out' | 'done' | null;
  customerName: string;
  phone: string;
  address: string;
  note: string;
  total: number;
  /** Кто собрал заказ: кассир или клиент в Telegram-боте */
  source?: 'staff' | 'telegram';
  items: ShopItem[];
}

const STATUS = { open: 'Ждёт оплату', paid: 'Оплачен', cancelled: 'Отменён' } as const;

/** Заказы из общего каталога. Оплата становится обычной продажей. */
export default function ShopPage() {
  const { can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [creating, setCreating] = useState(false);
  const [telegram, setTelegram] = useState(false);
  const orders = usePolling(() => shopApi.listOrders<ShopOrder[]>(), 15000);
  const delivery = hasModule('delivery');

  const pay = (id: number, method: 'cash' | 'card') => run(() => shopApi.payOrder(id, { method }), { success: 'Оплата принята' }).then(() => orders.refresh());
  const cancel = async (id: number) => {
    const c = await confirm({ title: `Отменить заказ #${id}?`, message: 'Заказ уйдёт в отменённые, товары не спишутся.', confirmText: 'Отменить заказ', danger: true, reason: { label: 'Причина' } });
    if (!c.ok) return;
    await run(() => shopApi.cancelOrder(id, { reason: c.reason ?? '' }), { success: 'Заказ отменён' });
    orders.refresh();
  };

  return (
    <div>
      <Toolbar updatedAt={orders.updatedAt} onRefresh={orders.refresh} loading={orders.loading} fill>
        <ShopTools />
        {/* Владелец заказы не собирает, но приём заказов из бота включает именно он */}
        {(can('shop.manage') || can('settings.manage')) && <Button size="sm" icon="send" onClick={() => setTelegram(true)}>Telegram</Button>}
        {can('shop.manage') && <Button size="sm" tone="primary" icon="plus" onClick={() => setCreating(true)}>Заказ</Button>}
      </Toolbar>
      {orders.error && <ErrorState message={orders.error} onRetry={orders.refresh} />}
      {!orders.loading && !orders.data?.length && <EmptyState icon="store" title="Заказов пока нет" text="Соберите заказ из того же каталога, что и касса." />}
      <div className={cn(cardList, cardListCols)}>
        {(orders.data ?? []).map((o) => (
          <article key={o.id} {...cardItem()}>
            <div className={itemMain}>
              <div className={itemTitle}>
                #{o.id} {o.customerName || formatPhone(o.phone) || 'Без имени'}
                {o.source === 'telegram' && <Badge tone="info" className="ml-2">Telegram</Badge>}
              </div>
              {o.source === 'telegram' && o.phone && o.customerName && <div className={itemSub}>{formatPhone(o.phone)}</div>}
              <div className={itemSub}>
                {o.items.map((i) => `${i.name} × ${i.qty}`).join(', ')}
                {o.fulfillment === 'delivery' ? ` · ${o.address}` : ' · самовывоз'}
              </div>
            </div>
            <div className="flex flex-col items-end gap-2">
              <b className="tabular-nums">{formatUZS(o.total)}</b>
              <Badge tone={o.status === 'paid' ? 'success' : o.status === 'open' ? 'warning' : 'neutral'}>{STATUS[o.status]}</Badge>
              {o.status === 'open' && can('shop.pay') && (
                <div className="flex gap-1.5">
                  <Button size="sm" tone="primary" disabled={pending} onClick={() => pay(o.id, 'cash')}>Наличные</Button>
                  <Button size="sm" disabled={pending} onClick={() => pay(o.id, 'card')}>Карта</Button>
                </div>
              )}
              {o.status === 'open' && can('shop.manage') && <Button size="sm" tone="ghost" disabled={pending} onClick={() => cancel(o.id)}>Отменить</Button>}
            </div>
          </article>
        ))}
      </div>
      {telegram && <TelegramOrdersSheet onClose={() => setTelegram(false)} />}
      {creating && <NewShopOrder delivery={delivery} onClose={() => setCreating(false)} onDone={() => { setCreating(false); orders.refresh(); }} />}
    </div>
  );
}

function NewShopOrder({ delivery, onClose, onDone }: { delivery: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const products = usePolling(() => barApi.listProducts<Product[]>(), 0);
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [toDoor, setToDoor] = useState(false);
  const [lines, setLines] = useState<Array<{ productId: number; name: string; qty: number }>>([]);
  const found = (products.data ?? []).filter((p) => p.isActive && p.forSale !== false && !p.byWeight && p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);

  const add = (p: Product) => setLines((cur) => {
    const same = cur.find((l) => l.productId === p.id);
    return same ? cur.map((l) => l.productId === p.id ? { ...l, qty: l.qty + 1 } : l) : [...cur, { productId: p.id, name: p.name, qty: 1 }];
  });

  const save = () => run(() => shopApi.createOrder({ customerName: name, phone, items: lines.map(({ productId, qty }) => ({ productId, qty })), fulfillment: toDoor ? 'delivery' : 'pickup', address }), { success: 'Заказ собран' }).then(onDone);

  return (
    <Sheet title="Заказ магазина" onClose={onClose} footer={
      <SheetActions onCancel={onClose} primaryText="Собрать" onPrimary={save} loading={pending} disabled={!lines.length || (toDoor && address.trim().length < 4)} />
    }>
      <div className="flex flex-col gap-3">
        <Field label="Имя"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Телефон"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        {delivery && (
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={toDoor} onChange={(e) => setToDoor(e.target.checked)} />
            Доставка
          </label>
        )}
        {toDoor && <Field label="Адрес"><Input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>}
        <Field label="Товар из каталога">
          <Input value={q} placeholder="Название" onChange={(e) => setQ(e.target.value)} />
        </Field>
        {found.map((p) => (
          <button key={p.id} type="button" className="flex justify-between gap-2 rounded-md border border-border px-3 py-2 text-left" onClick={() => add(p)}>
            <span>{p.name}</span><b className="tabular-nums">{formatUZS(p.price)}</b>
          </button>
        ))}
        {lines.map((l) => <div key={l.productId} className="text-[14px]">{l.name} × {l.qty}</div>)}
      </div>
    </Sheet>
  );
}
