/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatPhone, formatUZS } from '../../shared/format';
import type { Product } from '../../core/catalog/catalog.types';
import * as barApi from '../../core/bar/bar.api';
import ShopTools from '../../core/bar/components/ShopTools.solid';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery } from '../../solid/shared/hooks';
import { usePageRefresh } from '../../solid/shared/summary';
import { Input } from '../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, ErrorState, Field, Sheet, SheetActions, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction, useConfirm } from '../../solid/shared/ui';
import TelegramOrdersSheet from './components/TelegramOrdersSheet.solid';
import * as shopApi from './shop.api';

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

/**
 * Заказы из общего каталога. Оплата становится обычной продажей. Живые данные (темы shop и delivery): заказ, собранный
 * клиентом в Telegram-боте или кассиром на другом устройстве, оплата и отмена видны сразу — раньше экран спрашивал
 * сервер раз в 15 секунд; опрос остался только на случай, когда канал живых данных оборвался.
 */
export default function ShopPage() {
  const { can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [creating, setCreating] = createSignal(false);
  const [telegram, setTelegram] = createSignal(false);
  const orders = createLiveQuery({ fetch: () => shopApi.listOrders<ShopOrder[]>(), topics: ['shop', 'delivery'], pollMs: 15000 });
  usePageRefresh(() => orders.refresh());

  const pay = (id: number, method: 'cash' | 'card') => run(() => shopApi.payOrder(id, { method }), { success: 'Оплата принята' }).then(() => orders.refresh());
  const cancel = async (id: number) => {
    const c = await confirm({ title: `Отменить заказ #${id}?`, message: 'Заказ уйдёт в отменённые, товары не спишутся.', confirmText: 'Отменить заказ', danger: true, reason: { label: 'Причина' } });
    if (!c.ok) return;
    await run(() => shopApi.cancelOrder(id, { reason: c.reason ?? '' }), { success: 'Заказ отменён' });
    void orders.refresh();
  };

  return (
    <div>
      <Toolbar updatedAt={orders.updatedAt()} onRefresh={orders.refresh} loading={orders.loading()} fill>
        <ShopTools />
        {/* Владелец заказы не собирает, но приём заказов из бота включает именно он */}
        <Show when={can('shop.manage') || can('settings.manage')}>
          <Button size="sm" icon="send" onClick={() => setTelegram(true)}>
            Telegram
          </Button>
        </Show>
        <Show when={can('shop.manage')}>
          <Button size="sm" tone="primary" icon="plus" onClick={() => setCreating(true)}>
            Заказ
          </Button>
        </Show>
      </Toolbar>
      <Show when={orders.error()}>
        <ErrorState message={orders.error()} onRetry={orders.refresh} />
      </Show>
      <Show when={!orders.loading() && !orders.data()?.length}>
        <EmptyState icon="store" title="Заказов пока нет" text="Соберите заказ из того же каталога, что и касса." />
      </Show>
      <div class={cn(cardList, cardListCols)}>
        <For each={orders.data() ?? []}>
          {(o) => (
            <article {...cardItem()}>
              <div class={itemMain}>
                <div class={itemTitle}>
                  #{o.id} {o.customerName || formatPhone(o.phone) || 'Без имени'}
                  <Show when={o.source === 'telegram'}>
                    <Badge tone="info" class="ml-2">
                      Telegram
                    </Badge>
                  </Show>
                </div>
                <Show when={o.source === 'telegram' && o.phone && o.customerName}>
                  <div class={itemSub}>{formatPhone(o.phone)}</div>
                </Show>
                <div class={itemSub}>
                  {o.items.map((i) => `${i.name} × ${i.qty}`).join(', ')}
                  {o.fulfillment === 'delivery' ? ` · ${o.address}` : ' · самовывоз'}
                </div>
              </div>
              <div class="flex flex-col items-end gap-2">
                <b class="tabular-nums">{formatUZS(o.total)}</b>
                <Badge tone={o.status === 'paid' ? 'success' : o.status === 'open' ? 'warning' : 'neutral'}>{STATUS[o.status]}</Badge>
                <Show when={o.status === 'open' && can('shop.pay')}>
                  <div class="flex gap-1.5">
                    <Button size="sm" tone="primary" disabled={pending()} onClick={() => void pay(o.id, 'cash')}>
                      Наличные
                    </Button>
                    <Button size="sm" disabled={pending()} onClick={() => void pay(o.id, 'card')}>
                      Карта
                    </Button>
                  </div>
                </Show>
                <Show when={o.status === 'open' && can('shop.manage')}>
                  <Button size="sm" tone="ghost" disabled={pending()} onClick={() => void cancel(o.id)}>
                    Отменить
                  </Button>
                </Show>
              </div>
            </article>
          )}
        </For>
      </div>
      <Show when={telegram()}>
        <TelegramOrdersSheet onClose={() => setTelegram(false)} />
      </Show>
      <Show when={creating()}>
        <NewShopOrder
          delivery={hasModule('delivery')}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            void orders.refresh();
          }}
        />
      </Show>
    </div>
  );
}

/** Новый заказ: товары — из того же каталога, что на кассе (живой список: новый товар или цена видны сразу) */
function NewShopOrder(props: { delivery: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const products = createLiveQuery({ fetch: () => barApi.listProducts<Product[]>(), topics: ['products'] });
  const [q, setQ] = createSignal('');
  const [name, setName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [address, setAddress] = createSignal('');
  const [toDoor, setToDoor] = createSignal(false);
  const [lines, setLines] = createSignal<Array<{ productId: number; name: string; qty: number }>>([]);
  const found = createMemo(() => (products.data() ?? []).filter((p) => p.isActive && p.forSale !== false && !p.byWeight && p.name.toLowerCase().includes(q().trim().toLowerCase())).slice(0, 8));

  const add = (p: Product) =>
    setLines((cur) => {
      const same = cur.find((l) => l.productId === p.id);
      return same ? cur.map((l) => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l)) : [...cur, { productId: p.id, name: p.name, qty: 1 }];
    });

  const save = () =>
    run(() => shopApi.createOrder({ customerName: name(), phone: phone(), items: lines().map(({ productId, qty }) => ({ productId, qty })), fulfillment: toDoor() ? 'delivery' : 'pickup', address: address() }), { success: 'Заказ собран' }).then(
      (r) => r !== undefined && props.onDone(),
    );

  return (
    <Sheet
      title="Заказ магазина"
      onClose={props.onClose}
      footer={<SheetActions onCancel={props.onClose} primaryText="Собрать" onPrimary={() => void save()} loading={pending()} disabled={!lines().length || (toDoor() && address().trim().length < 4)} />}
    >
      <div class="flex flex-col gap-3">
        <Field label="Имя">
          <Input value={name()} onInput={(e) => setName(e.currentTarget.value)} />
        </Field>
        <Field label="Телефон">
          <Input value={phone()} onInput={(e) => setPhone(e.currentTarget.value)} />
        </Field>
        <Show when={props.delivery}>
          <label class="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={toDoor()} onChange={(e) => setToDoor(e.currentTarget.checked)} />
            Доставка
          </label>
        </Show>
        <Show when={toDoor()}>
          <Field label="Адрес">
            <Input value={address()} onInput={(e) => setAddress(e.currentTarget.value)} />
          </Field>
        </Show>
        <Field label="Товар из каталога">
          <Input value={q()} placeholder="Название" onInput={(e) => setQ(e.currentTarget.value)} />
        </Field>
        <For each={found()}>
          {(p) => (
            <button type="button" class="flex justify-between gap-2 rounded-md border border-border px-3 py-2 text-left" onClick={() => add(p)}>
              <span>{p.name}</span>
              <b class="tabular-nums">{formatUZS(p.price)}</b>
            </button>
          )}
        </For>
        <For each={lines()}>
          {(l) => (
            <div class="text-[14px]">
              {l.name} × {l.qty}
            </div>
          )}
        </For>
      </div>
    </Sheet>
  );
}
