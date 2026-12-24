import { createSignal, For, Show } from 'solid-js';
import { formatTime, formatUZS } from '@/shared/format';
import type { Product } from '@/core/catalog/catalog.types';
import ProductBrowser from '@/core/bar/components/ProductBrowser.solid';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { useNavigate } from '@/solid/shared/router';
import { Icon } from '@/solid/shared/icons.solid';
import { NativeSelect } from '@/solid/components/ui/parts.solid';
import { Badge, Button, IconButton, Menu, Sheet, SheetActions, useAction, useConfirm, useTaps, type MenuItem } from '@/solid/shared/ui';
import type { CafeItem, CafeOrder, CafeTable } from '../cafe.types';
import { ITEM_STATUS, serviceFor } from '../cafe.order';
import DishOptionsPicker from './DishOptionsPicker.solid';
import OrderPaySheet from './OrderPaySheet.solid';
import { rpc } from '@/shared/rpc';
import { productsList } from '@/core/bar/bar.data';

/**
 * Заказ стола или с собой (как OrderSheet.tsx): блюда со статусами, «На кухню», «Подано», счёт, пречек, пересадка, отмена.
 * Новые позиции официант меняет свободно; ушедшие на кухню — отменяет кассир с причиной.
 * Заказ живой (тема cafe): кухня отметила «готовлю» или «готово», другой официант добавил блюдо, заказ оплатили
 * на другой кассе — открытое окно показывает это сразу. Раньше окно знало только о своих действиях.
 */
export default function OrderSheet(props: { initial: CafeOrder; tables: CafeTable[]; servicePct?: number; onClose: () => void; onChanged: () => void }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { run, pending } = useAction();
  const taps = useTaps();
  const confirm = useConfirm();
  const q = createLiveQuery({ fetch: () => rpc.cafe.orders.get({ id: props.initial.id }), topics: ['cafe'] });
  q.setData(props.initial);
  const o = () => q.data() ?? props.initial;
  const [adding, setAdding] = createSignal(false);
  const [paying, setPaying] = createSignal(false);
  const [moving, setMoving] = createSignal(false);
  const waiter = () => can('orders.manage');
  const cashier = () => can('orders.pay') || can('session.void');
  const open = () => o().status === 'open';
  const servicePct = () => props.servicePct ?? 0;
  const due = () => o().total + (o().tableId ? serviceFor(o().total, servicePct()) : 0);

  /** Действие с заказом: функция сервера отвечает заказом целиком — он сразу в окне */
  const call = async (action: () => Promise<CafeOrder>, success?: string) => {
    // Блюда, которые официант только что нажал, ещё в пути — сначала они
    const r = await run(() => taps.settled().then(action), { success });
    if (r) took(r);
    return r;
  };
  const took = (r: CafeOrder) => {
    q.setData(r);
    props.onChanged();
  };
  const addDish = (p: Product) => taps.tap(`dish:${p.id}`, 1, (n) => rpc.cafe.orders.addItem({ id: o().id, productId: p.id, qty: Math.min(99, n), options: [], note: '' }), took);
  /** С вариантами и комментарием — из своего окна, одной кнопкой */
  const addChosen = async (p: Product, x: { options: number[]; qty: number; note: string }) => !!(await call(() => rpc.cafe.orders.addItem({ id: o().id, productId: p.id, ...x })));
  /** Сколько порций на экране: записанные и нажатые только что */
  const portions = (i: CafeItem) => i.qty + taps.waiting(`item:${i.id}`);
  const change = (i: CafeItem, by: 1 | -1) => {
    const want = portions(i) + by;
    if (want > 99) return;
    if (want < 1) return void call(() => rpc.cafe.orders.cancelItem({ itemId: i.id }));
    taps.tap(`item:${i.id}`, by, (n) => rpc.cafe.orders.updateItem({ itemId: i.id, qty: Math.max(1, i.qty + n) }), took);
  };
  /** Порций блюда в неотправленном заказе — для числа на плитке меню */
  const picked = () => {
    const out: Record<number, number> = {};
    const add = (id: number, n: number) => (out[id] = (out[id] ?? 0) + n);
    for (const i of items()) if (i.status === 'new') add(i.productId, i.qty);
    for (const [key, n] of Object.entries(taps.all())) if (key.startsWith('dish:')) add(Number(key.slice(5)), n);
    return out;
  };

  const items = () => o().items.filter((i) => i.status !== 'cancelled');
  const cancelled = () => o().items.filter((i) => i.status === 'cancelled');

  const itemActions = (i: CafeItem): MenuItem[] => {
    const out: MenuItem[] = [];
    if (i.status === 'new' && waiter()) {
      out.push({
        label: i.note ? 'Изменить комментарий' : 'Комментарий для кухни',
        icon: 'edit',
        onClick: async () => {
          const c = await confirm({ title: i.name, confirmText: 'Сохранить', reason: { label: 'Комментарий', placeholder: 'без лука, острое…', initial: i.note } });
          if (c.ok) await call(() => rpc.cafe.orders.updateItem({ itemId: i.id, note: c.reason ?? '' }));
        },
      });
    }
    // Напиток или блюдо без кухни — сразу «подано»
    if (waiter() && ['new', 'sent', 'cooking'].includes(i.status)) {
      out.push({ label: 'Подано (без кухни)', icon: 'check', onClick: () => void call(() => rpc.cafe.kitchen.setStatus({ itemId: i.id, status: 'served' }), 'Подано') });
    }
    if (i.status !== 'served' && (i.status === 'new' ? waiter() : cashier())) {
      out.push({
        label: 'Отменить',
        icon: 'trash',
        danger: true,
        onClick: async () => {
          if (i.status === 'new') return void call(() => rpc.cafe.orders.cancelItem({ itemId: i.id }));
          const c = await confirm({ title: `Отменить «${i.name}»?`, message: 'Блюдо уже на кухне — укажите причину.', confirmText: 'Отменить', danger: true, reason: { label: 'Причина', required: true } });
          if (c.ok) await call(() => rpc.cafe.orders.cancelItem({ itemId: i.id, reason: c.reason }), 'Позиция отменена');
        },
      });
    }
    return out;
  };

  const menu = (): MenuItem[] => {
    const out: MenuItem[] = [];
    if (items().length > 0) out.push({ label: o().status === 'paid' ? 'Чек' : 'Пречек (счёт гостю)', icon: 'printer', onClick: () => navigate(`/print/order/${o().id}`) });
    if (open() && waiter()) out.push({ label: 'Пересадить', icon: 'move', onClick: () => setMoving(true) });
    if (open() && (waiter() || cashier())) {
      out.push({
        label: 'Отменить заказ',
        icon: 'trash',
        danger: true,
        onClick: async () => {
          const kitchen = o().items.some((i) => !['new', 'cancelled'].includes(i.status));
          const c = await confirm({
            title: 'Отменить заказ?',
            message: kitchen ? 'В заказе есть блюда с кухни — укажите причину.' : 'Стол освободится.',
            confirmText: 'Отменить заказ',
            danger: true,
            reason: kitchen ? { label: 'Причина', required: true } : undefined,
          });
          if (!c.ok) return;
          const r = await call(() => rpc.cafe.orders.cancel({ id: o().id, reason: c.reason ?? '' }), 'Заказ отменён');
          if (r) props.onClose();
        },
      });
    }
    return out;
  };

  const footer = () =>
    open() && o().newCount > 0 && waiter() ? (
      <SheetActions onCancel={props.onClose} cancelText="Закрыть" primaryText={`На кухню · ${o().newCount}`} primaryIcon="send" loading={pending()} onPrimary={() => void call(() => rpc.cafe.orders.send({ id: o().id }), 'Отправлено на кухню')} />
    ) : open() && items().length > 0 && can('orders.pay') ? (
      <SheetActions onCancel={props.onClose} cancelText="Закрыть" primaryText={`Счёт · ${formatUZS(due())}`} primaryIcon="cash" tone="success" onPrimary={() => setPaying(true)} />
    ) : (
      <SheetActions onCancel={props.onClose} cancelText="Закрыть" />
    );

  return (
    <>
      <Sheet
        title={
          <>
            <span class="truncate">{o().tableName ?? (o().label || 'С собой')}</span>
            <Show when={o().status !== 'open'}>
              <Badge tone={o().status === 'paid' ? 'success' : 'danger'}>{o().status === 'paid' ? 'оплачен' : 'отменён'}</Badge>
            </Show>
            <Show when={menu().length > 0}>
              <span style={{ 'margin-left': 'auto' }}>
                <Menu items={menu()} label="Действия с заказом" />
              </span>
            </Show>
          </>
        }
        onClose={props.onClose}
        locked={pending()}
        wide
        footer={footer()}
      >
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-muted-foreground">
          <span>открыт в {formatTime(o().openedAt)}</span>
          <Show when={o().waiterName}>
            <span>
              официант: <b class="text-foreground">{o().waiterName}</b>
            </span>
          </Show>
          <Show when={o().guests > 0}>
            <span>гостей: {o().guests}</span>
          </Show>
        </div>

        <Show when={items().length > 0} fallback={<div class="rounded-md border border-dashed border-border p-4 text-center text-muted-foreground">Заказ пустой — добавьте блюда из меню.</div>}>
          <div class="flex flex-col gap-1.5">
            <For each={items()}>
              {(i) => {
                const acts = () => (open() ? itemActions(i) : []);
                return (
                  <div class="flex min-h-[52px] items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
                    <div class="min-w-0 flex-1">
                      <b class="block leading-[1.25] [overflow-wrap:anywhere]">{i.name}</b>
                      <Show when={i.options.length > 0}>
                        <div class="text-[12.5px] text-muted-foreground">{i.options.map((x) => x.name).join(', ')}</div>
                      </Show>
                      <div class="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-muted-foreground">
                        <Badge tone={ITEM_STATUS[i.status].tone}>{ITEM_STATUS[i.status].label}</Badge>
                        <span class="tabular-nums">
                          {i.qty > 1 ? `${formatUZS(i.price)} × ${i.qty} = ` : ''}
                          <b class="text-foreground">{formatUZS(i.price * i.qty)}</b>
                        </span>
                        <Show when={i.note}>
                          <span class="font-semibold text-money-debt">{i.note}</span>
                        </Show>
                      </div>
                    </div>
                    <Show when={open() && i.status === 'new' && waiter()}>
                      <div class="flex shrink-0 items-center gap-1">
                        <IconButton
                          icon="minus"
                          label={`Меньше «${i.name}»`}
                          onClick={() => change(i, -1)}
                        />
                        <b class="w-6 text-center tabular-nums">{portions(i)}</b>
                        <IconButton icon="plus" label={`Больше «${i.name}»`} onClick={() => change(i, 1)} />
                      </div>
                    </Show>
                    <Show when={open() && waiter() && i.status === 'ready'}>
                      <Button tone="success" size="sm" icon="check" onClick={() => void call(() => rpc.cafe.kitchen.setStatus({ itemId: i.id, status: 'served' }), 'Подано')}>
                        Подано
                      </Button>
                    </Show>
                    <Show when={acts().length > 0}>
                      <Menu items={acts()} label={i.name} />
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
        <Show when={cancelled().length > 0}>
          <div class="text-[12.5px] text-muted-foreground">
            Отменено: {cancelled().map((i) => `${i.name} × ${i.qty}${i.cancelReason ? ` (${i.cancelReason})` : ''}`).join(', ')}
          </div>
        </Show>

        <Show when={open() && o().tableId && servicePct() > 0 && o().total > 0}>
          <div class="flex justify-between text-[14px] text-muted-foreground">
            <span>Обслуживание {servicePct()}%</span>
            <span class="tabular-nums">{formatUZS(serviceFor(o().total, servicePct()))}</span>
          </div>
        </Show>
        <Show when={open()}>
          <div class="flex items-center justify-between gap-2">
            <span class="flex min-w-0 flex-col leading-tight">
              <span class="text-[13px] text-muted-foreground">Итого</span>
              <b class="text-[18px] whitespace-nowrap tabular-nums">{formatUZS(due())}</b>
            </span>
            <Show when={waiter()}>
              <Button tone="secondary" icon="plus" class="shrink-0" onClick={() => setAdding(true)}>
                Добавить блюда
              </Button>
            </Show>
          </div>
        </Show>
      </Sheet>

      <Show when={adding()}>
        <MenuPicker
          onClose={() => setAdding(false)}
          onPick={addDish}
          onChosen={addChosen}
          counts={picked()}
        />
      </Show>
      <Show when={paying()}>
        <OrderPaySheet
          order={o()}
          servicePct={o().tableId ? servicePct() : 0}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            props.onChanged();
            props.onClose();
          }}
        />
      </Show>
      <Show when={moving()}>
        <MoveSheet
          order={o()}
          tables={props.tables}
          onClose={() => setMoving(false)}
          onMove={async (tableId) => {
            const r = await call(() => rpc.cafe.orders.move({ id: o().id, tableId }), 'Пересадили');
            if (r) setMoving(false);
          }}
        />
      </Show>
    </>
  );
}

/**
 * Меню: нажатие на блюдо добавляет одну порцию (новые позиции — до отправки на кухню); блюдо с вариантами — сначала выбор.
 * Меню живое (тема products): блюдо, выключенное или добавленное в каталоге, сразу видно.
 */
function MenuPicker(props: { onClose: () => void; onPick: (p: Product) => void; onChosen: (p: Product, x: { options: number[]; qty: number; note: string }) => Promise<boolean>; counts: Record<number, number> }) {
  const menu = createLiveQuery(productsList);
  // Заказ считает порции; товар на вес пробивают через кассу
  const list = () => (menu.data() ?? []).filter((p) => p.isActive && p.forSale !== false && !p.byWeight);
  const [choosing, setChoosing] = createSignal<Product | null>(null);
  return (
    <Show
      when={choosing()}
      fallback={
        <Sheet title="Меню" onClose={props.onClose} wide footer={<SheetActions onCancel={props.onClose} cancelText="Готово" />}>
          <Show when={!(menu.loading() && !menu.data())} fallback={<div class="text-muted-foreground">Загрузка меню…</div>}>
            <Show when={list().length > 0} fallback={<div class="text-muted-foreground">Меню пустое — добавьте блюда в разделе «Меню».</div>}>
              <ProductBrowser products={list()} cart={props.counts} onPick={(p) => (p.options?.length ? setChoosing(p) : props.onPick(p))} />
            </Show>
          </Show>
          <div class="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <Icon name="info" size={16} /> Комментарий для кухни («без лука») — в меню «⋯» у позиции заказа.
          </div>
        </Sheet>
      }
    >
      {(p) => <DishOptionsPicker product={p()} onClose={() => setChoosing(null)} onAdd={(v) => props.onChosen(p(), v)} />}
    </Show>
  );
}

function MoveSheet(props: { order: CafeOrder; tables: CafeTable[]; onClose: () => void; onMove: (tableId: number | null) => Promise<void> }) {
  const [to, setTo] = createSignal('');
  return (
    <Sheet
      title="Пересадить гостей"
      onClose={props.onClose}
      footer={<SheetActions onCancel={props.onClose} primaryText="Пересадить" disabled={!to()} onPrimary={() => void props.onMove(to() === 'takeaway' ? null : Number(to()))} />}
    >
      <NativeSelect value={to()} onChange={(e) => setTo(e.currentTarget.value)} aria-label="Новый стол">
        <option value="">Выберите стол</option>
        <For each={props.tables.filter((t) => t.id !== props.order.tableId)}>
          {(t) => (
            <option value={t.id}>
              {t.name}
              {t.zone ? ` · ${t.zone}` : ''}
            </option>
          )}
        </For>
        <option value="takeaway">С собой</option>
      </NativeSelect>
    </Sheet>
  );
}
