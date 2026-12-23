import { createMemo, createSignal, For, Show } from 'solid-js';
import { formatQty, formatUZS, todayISO } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import type { IconName } from '../../../solid/shared/icons.solid';
import { Button, Field, MoneyInput, NumberStepper, Sheet, SheetActions, useAction } from '../../../solid/shared/ui';
import { rpc } from '@/shared/rpc';
import { printLabels } from '../shopTools.shared';
import { productsList } from '../bar.data';

/**
 * Ценники, заказ поставщику и сроки (как ShopTools.tsx у кассы бара). Живые данные: товары и цены (тема products),
 * заказы поставщику — принятые или отменённые на другом устройстве (products), поставщики (suppliers), остатки
 * партий после продаж и оплаты заказов магазина (products, sales, shop).
 */
export function createShopTools() {
  const { can } = useAuth();
  const [open, setOpen] = createSignal<null | 'labels' | 'order' | 'expiry'>(null);
  const manage = () => can('bar.manage');
  const see = () => manage() || can('bar.sell') || can('reports.view');
  /** Действия — кнопками или строками меню «Ещё»: решает экран */
  const actions = (): Array<{ label: string; icon: IconName; onClick: () => void }> => [
    ...(manage()
      ? [
          { label: 'Ценники', icon: 'printer' as const, onClick: () => setOpen('labels') },
          { label: 'Заказ поставщику', icon: 'truck' as const, onClick: () => setOpen('order') },
        ]
      : []),
    ...(see() ? [{ label: 'Сроки', icon: 'clock' as const, onClick: () => setOpen('expiry') }] : []),
  ];
  const sheets = () => (
    <>
      <Show when={open() === 'labels'}>
        <LabelsSheet onClose={() => setOpen(null)} />
      </Show>
      <Show when={open() === 'order'}>
        <OrdersSheet onClose={() => setOpen(null)} />
      </Show>
      <Show when={open() === 'expiry'}>
        <ExpirySheet onClose={() => setOpen(null)} />
      </Show>
    </>
  );
  return { actions, sheets };
}

/** Те же действия кнопками — на странице «Магазин» */
export default function ShopTools() {
  const tools = createShopTools();
  return (
    <>
      <For each={tools.actions()}>
        {(x) => (
          <Button tone="secondary" size="sm" icon={x.icon} onClick={x.onClick}>
            {x.label}
          </Button>
        )}
      </For>
      {tools.sheets()}
    </>
  );
}

function LabelsSheet(props: { onClose: () => void }) {
  const products = createLiveQuery(productsList);
  const [q, setQ] = createSignal('');
  const [picked, setPicked] = createSignal<number[]>([]);
  const [copies, setCopies] = createSignal('1');
  const list = createMemo(() => (products.data() ?? []).filter((p) => p.isActive && p.forSale !== false && p.name.toLowerCase().includes(q().trim().toLowerCase())));
  const toggle = (id: number) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  return (
    <Sheet
      title="Ценники"
      onClose={props.onClose}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText="Печать"
          primaryIcon="printer"
          disabled={!picked().length}
          onPrimary={() => {
            const n = Math.min(20, Math.max(1, Number(copies()) || 1));
            // Цена — на момент печати: живые данные уже подтянули изменённую на другом устройстве
            const rows = (products.data() ?? []).filter((p) => picked().includes(p.id)).map((p) => ({ name: p.name, price: p.price, barcode: p.barcode, copies: n }));
            printLabels(rows);
          }}
        />
      }
    >
      <div class="flex flex-col gap-2">
        <Field label="Сколько ценников на товар">
          <NumberStepper value={copies()} onChange={setCopies} min={1} max={20} label="Число ценников" />
        </Field>
        <Field label="Товары">
          <Input value={q()} placeholder="Название" onInput={(e) => setQ(e.currentTarget.value)} />
        </Field>
        <For each={list().slice(0, 30)}>
          {(p) => (
            <label class="flex items-center gap-2 text-[14px]">
              <input type="checkbox" checked={picked().includes(p.id)} onChange={() => toggle(p.id)} />
              <span class="min-w-0 flex-1 truncate">{p.name}</span>
              <b class="tabular-nums">{formatUZS(p.price)}</b>
            </label>
          )}
        </For>
      </div>
    </Sheet>
  );
}

function OrdersSheet(props: { onClose: () => void }) {
  const { watches } = useAuth();
  const { run, pending } = useAction();
  const orders = createLiveQuery({ fetch: () => rpc.products.supplierOrders.list(), topics: ['products'] });
  const suppliers = createLiveQuery({ fetch: () => rpc.suppliers.list(), topics: ['suppliers'] });
  const products = createLiveQuery(productsList);
  const [supplierId, setSupplierId] = createSignal('');
  const [productId, setProductId] = createSignal('');
  const [qty, setQty] = createSignal('1');
  const [cost, setCost] = createSignal<number | null>(null);
  const [expires, setExpires] = createSignal('');
  const [lines, setLines] = createSignal<Array<{ productId: number; name: string; qty: number; unitCost: number; expiresOn: string | null }>>([]);
  const active = createMemo(() => (products.data() ?? []).filter((p) => p.isActive));
  // Владелец товар руками не принимает — это делает кассир на смене
  const handsOff = watches;

  function addLine() {
    const p = active().find((x) => x.id === Number(productId()));
    const c = cost();
    if (!p || !qty() || c === null) return;
    setLines((cur) => [...cur, { productId: p.id, name: p.name, qty: Number(qty()) || 1, unitCost: c, expiresOn: expires() || null }]);
    setQty('1');
    setExpires('');
  }
  async function save() {
    const r = await run(
      () => rpc.products.supplierOrders.create({ supplierId: Number(supplierId()), items: lines().map(({ productId: id, qty: q, unitCost, expiresOn }) => ({ productId: id, qty: q, unitCost, expiresOn })) }),
      { success: 'Заказ поставщику записан' },
    );
    if (r) {
      setLines([]);
      void orders.refresh();
    }
  }

  return (
    <Sheet title="Заказ поставщику" onClose={props.onClose} wide>
      <div class="flex flex-col gap-3">
        <For each={(orders.data() ?? []).filter((o) => o.status === 'ordered')}>
          {(o) => (
            <div class="rounded-md border border-border p-2.5 text-[14px]">
              <b>{o.supplierName}</b>
              <div class="text-muted-foreground">{o.items.map((i) => `${i.name} × ${i.qty}${i.expiresOn ? ` до ${i.expiresOn}` : ''}`).join(', ')}</div>
              <div class="mt-2 flex gap-2">
                <Show when={!handsOff()}>
                  <Button size="sm" tone="primary" disabled={pending()} onClick={() => void run(() => rpc.products.supplierOrders.receive({ id: o.id, paidMethod: null }), { success: 'Товар принят на склад' }).then(() => orders.refresh())}>
                    Принять
                  </Button>
                </Show>
                <Button size="sm" tone="ghost" disabled={pending()} onClick={() => void run(() => rpc.products.supplierOrders.cancel({ id: o.id }), { success: 'Заказ отменён' }).then(() => orders.refresh())}>
                  Отменить
                </Button>
              </div>
            </div>
          )}
        </For>
        <Field label="Поставщик">
          <NativeSelect value={supplierId()} onChange={(e) => setSupplierId(e.currentTarget.value)}>
            <option value="">Выберите</option>
            <For each={(suppliers.data()?.suppliers ?? []).filter((s) => s.isActive)}>{(s) => <option value={s.id}>{s.name}</option>}</For>
          </NativeSelect>
        </Field>
        <Field label="Товар">
          <NativeSelect
            value={productId()}
            onChange={(e) => {
              setProductId(e.currentTarget.value);
              const p = active().find((x) => x.id === Number(e.currentTarget.value));
              if (p) setCost(p.costPrice || null);
            }}
          >
            <option value="">Выберите</option>
            <For each={active()}>{(p) => <option value={p.id}>{p.name}</option>}</For>
          </NativeSelect>
        </Field>
        <div class="grid grid-cols-2 gap-2">
          <Field label="Количество">
            <NumberStepper value={qty()} onChange={setQty} min={1} label="Количество в заказе" />
          </Field>
          <Field label="Закуп, сум">
            <MoneyInput value={cost()} onChange={setCost} />
          </Field>
        </div>
        <Field label="Срок годности" hint="Пусто — без срока">
          <Input type="date" value={expires()} onInput={(e) => setExpires(e.currentTarget.value)} />
        </Field>
        <Button tone="secondary" disabled={!productId() || cost() === null} onClick={addLine}>
          В заказ
        </Button>
        <For each={lines()}>
          {(l) => (
            <div class="text-[14px]">
              {l.name} × {l.qty} · {formatUZS(l.unitCost)}
              {l.expiresOn ? ` · до ${l.expiresOn}` : ''}
            </div>
          )}
        </For>
        <Button tone="primary" disabled={pending() || !supplierId() || !lines().length} onClick={() => void save()}>
          Заказать
        </Button>
      </div>
    </Sheet>
  );
}

function ExpirySheet(props: { onClose: () => void }) {
  const batches = createLiveQuery({ fetch: () => rpc.products.batches({ days: 60 }), topics: ['products', 'sales', 'shop'] });
  const today = todayISO();
  return (
    <Sheet title="Сроки годности" onClose={props.onClose}>
      <div class="flex flex-col gap-2">
        <Show when={(batches.data() ?? []).length === 0}>
          <div class="text-[14px] text-muted-foreground">В ближайшие 60 дней ничего не кончается.</div>
        </Show>
        <For each={batches.data() ?? []}>
          {(b) => (
            <div class="flex items-baseline justify-between gap-2 text-[14px]">
              <span>
                {b.name} · {formatQty(b.qty, { byWeight: b.byWeight })}
              </span>
              <b class={b.expiresOn < today ? 'text-money-out' : ''}>{b.expiresOn < today ? `просрочен ${b.expiresOn}` : b.expiresOn}</b>
            </div>
          )}
        </For>
      </div>
    </Sheet>
  );
}
