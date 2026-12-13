/** @jsxImportSource solid-js */
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { formatTime, formatUZS, itemQtyLabel, kgText, methodLabel, plural } from '../../shared/format';
import { screens, type ProductAction } from '../../shared/screens';
import type { Product, SaleRow } from '../catalog/catalog.types';
import * as settingsApi from '../settings/settings.api';
import type { BusinessSettings } from '../settings/settings.types';
import { useAuth } from '../../solid/shared/auth';
import { createBarcodeWedge, createLiveQuery, createMediaQuery } from '../../solid/shared/hooks';
import { Icon, type IconName } from '../../solid/shared/icons.solid';
import { useLocation, useNavigate } from '../../solid/shared/router';
import { ScreenPart } from '../../solid/shared/ScreenPart.solid';
import { usePageRefresh, useSummaryRefresh } from '../../solid/shared/summary';
import DataTable from '../../solid/shared/DataTable.solid';
import { Badge, Button, EmptyState, ErrorState, IconButton, Menu, Skeleton, Toolbar, cardItem, cardList, cartBar, itemMain, itemSide, itemSub, itemTitle, sectionTitle, useAction, useConfirm, useToast, type MenuItem } from '../../solid/shared/ui';
import { createBarCart } from './bar.cart.solid';
import { canAdd } from './bar.cart.store';
import BarcodeScanner from './components/BarcodeScanner.solid';
import CheckoutSheet from './components/CheckoutSheet.solid';
import ProductBrowser from './components/ProductBrowser.solid';
import { ProductSheet, StockSheet } from './components/ProductSheets.solid';
import ReceiptSheet, { ReceiptsSheet } from './components/ReceiptSheet.solid';
import ReturnSheet from './components/ReturnSheet.solid';
import ShopTools from './components/ShopTools.solid';
import StockOverviewSheet from './components/StockOverviewSheet.solid';
import SuppliersSheet from './components/SuppliersSheet.solid';
import WeightSheet from './components/WeightSheet.solid';
import * as barApi from './bar.api';

/**
 * Бар / касса (как bar.page.tsx): товары плитками, общая корзина, продажи за сегодня, склад, возвраты, поставщики.
 * Живые данные: продажа на другой кассе, на столе или в кафе, приход и списание меняют остаток на плитке сразу,
 * а новый чек появляется в «Продажах за сегодня» (раньше — опрос раз в 30 секунд). Открытые окна товара — тоже
 * живые: они показывают товар из хранилища страницы, а не копию на момент открытия.
 */
export default function BarPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, can, hasModule } = useAuth();
  const desktop = createMediaQuery('(min-width: 1024px)');
  const refreshSummary = useSummaryRefresh();
  const confirm = useConfirm();
  const toast = useToast();
  const { run } = useAction();
  const products = createLiveQuery({ fetch: () => barApi.listProducts<Product[]>(), topics: ['products'], pollMs: 30000 });
  const sales = createLiveQuery({ fetch: () => barApi.listSales<SaleRow[]>(), topics: ['sales'], pollMs: 30000 });
  const settings = createLiveQuery({ fetch: () => settingsApi.getBusiness<BusinessSettings>(), topics: ['settings'] });
  // Действия модулей в меню товара (кафе: варианты и добавки)
  const productActions = () => screens().flatMap((x) => x.productActions ?? []).filter((a) => !a.module || hasModule(a.module));
  // Склад отдельно от бара (настройка клуба): продают только с бара, на бар выдают со склада
  const separate = () => !!settings.data()?.separateWarehouse;
  const cart = createBarCart();
  const [overview, setOverview] = createSignal(false);
  const [checkout, setCheckout] = createSignal(false);
  const [editing, setEditing] = createSignal<number | 'new' | null>(null);
  const [stockId, setStockId] = createSignal<number | null>(null);
  const [scanning, setScanning] = createSignal(false);
  const [receipt, setReceipt] = createSignal(false);
  const [receipts, setReceipts] = createSignal(false);
  const [newBarcode, setNewBarcode] = createSignal('');
  const [optionsFor, setOptionsFor] = createSignal<{ action: ProductAction; productId: number } | null>(null);
  // Товар на вес: окно ввода веса
  const [weighId, setWeighId] = createSignal<number | null>(null);
  // Возврат товара: true — найти чек, число — сразу этот чек
  const [returning, setReturning] = createSignal<number | true | null>(null);
  const [suppliersOpen, setSuppliersOpen] = createSignal(false);
  const refunder = () => can('sales.refund');
  // Владелец товар не двигает и возвраты не оформляет — только смотрит историю
  const watcher = () => user()?.role === 'owner';
  const seesSuppliers = () => can('bar.manage') || can('expenses.manage') || can('reports.view');
  const shop = () => user()?.industry === 'shop';
  const seller = () => can('bar.sell');
  const manager = () => can('bar.manage');

  const reloadAll = async () => {
    await Promise.all([products.refresh(), sales.refresh(), settings.refresh(), refreshSummary()]);
  };
  usePageRefresh(reloadAll);
  /** Своё действие: живые данные обновят списки, сводке (шапка, значки меню) — сказать самим */
  const done = () => void refreshSummary();

  const list = () => products.data() ?? [];
  const byId = createMemo(() => new Map(list().map((p) => [p.id, p])));
  // Сырьё для техкарт на складе есть, но отдельно не продаётся
  const sellable = createMemo(() => list().filter((p) => p.isActive && p.forSale !== false));
  const categories = createMemo(() => [...new Set(list().map((p) => p.category))]);
  const saleRows = () => sales.data() ?? [];
  // Корзина могла пролежать (или товар продали на другой кассе): свежие цены и остатки
  createEffect(() => {
    const ps = products.data();
    if (ps) cart.sync(ps);
  });
  // Окна товара — по номеру из живого списка: товар удалили на другой кассе — окно закрывается
  const stockProduct = () => (stockId() === null ? undefined : byId().get(stockId()!));
  const weighProduct = () => (weighId() === null ? undefined : byId().get(weighId()!));
  const editProduct = () => (typeof editing() === 'number' ? byId().get(editing() as number) : undefined);

  /** Штрихкод (камера, сканер-клавиатура или ввод в поиске): товар — в корзину; нового — завести */
  const onCode = (code: string): boolean => {
    const p = sellable().find((x) => x.barcode && x.barcode === code);
    // Весовой штрихкод с этикетки весов (EAN-13 на «2»): первые 7 цифр — код товара в весах, следующие 5 — вес в граммах
    if (!p && /^2\d{12}$/.test(code)) {
      const w = sellable().find((x) => x.byWeight && x.barcode === code.slice(0, 7));
      const grams = Number(code.slice(7, 12));
      if (w && seller() && grams > 0) {
        const have = cart.qty()[w.id] ?? 0;
        if (!w.trackStock || w.stockQty - have >= grams) {
          cart.add(w, grams);
          toast.success(`${w.name} ${kgText(grams)} кг — в корзине`);
        } else toast.error(`${w.name}: в наличии только ${kgText(Math.max(0, w.stockQty - have))} кг`);
        return true;
      }
      if (!w) {
        toast.error(`Весовая этикетка: товара с кодом весов ${code.slice(0, 7)} нет. Впишите этот код в штрихкод товара на вес.`);
        return true;
      }
    }
    if (p && seller() && p.byWeight) {
      setScanning(false);
      setWeighId(p.id);
      return true;
    }
    if (p && seller()) {
      if (canAdd(p, cart.qty()[p.id] ?? 0)) {
        cart.add(p);
        toast.success(`${p.name} — в корзине`);
      } else toast.error(`${p.name}: больше нет в наличии`);
      return true;
    }
    if (p) return false;
    if (manager()) {
      setScanning(false);
      setNewBarcode(code);
      setEditing('new');
      toast.success(`Новый товар со штрихкодом ${code}`);
      return true;
    }
    if (/^\d{6,}$/.test(code)) {
      toast.error(`Товара со штрихкодом ${code} нет. Попросите администратора добавить его.`);
      return true;
    }
    return false;
  };
  // Сканер-«клавиатура» (USB/Bluetooth) работает на этой странице без нажатия в поле поиска
  createBarcodeWedge((code) => void onCode(code), () => seller() || manager());

  const canDeleteSale = (s: SaleRow) =>
    s.editable && (can('session.void') || (seller() && s.createdById === user()?.id && Date.now() - new Date(s.createdAt).getTime() <= 5 * 60 * 1000));

  /** Кнопки склада и возврата над товарами */
  const stockActions = (): Array<{ label: string; icon: IconName; onClick: () => void }> => [
    ...((seller() || manager()) && list().length > 0
      ? [watcher() ? { label: 'Приходы', icon: 'history' as IconName, onClick: () => setReceipts(true) } : { label: 'Приход', icon: 'plus' as IconName, onClick: () => setReceipt(true) }]
      : []),
    ...((seller() || manager()) && list().some((p) => p.trackStock)
      ? [
          { label: separate() ? 'Склад и бар' : 'Остатки', icon: 'box' as IconName, onClick: () => setOverview(true) },
          { label: 'Ревизия', icon: 'check' as IconName, onClick: () => navigate('/stock-count') },
        ]
      : []),
    ...(seesSuppliers() && list().length > 0 ? [{ label: 'Поставщики', icon: 'truck' as IconName, onClick: () => setSuppliersOpen(true) }] : []),
    ...(refunder() && list().length > 0 ? [{ label: 'Возврат', icon: 'undo' as IconName, onClick: () => setReturning(true) }] : []),
  ];

  /** Возврат и удаление чека — одни и те же в таблице и в карточках */
  const saleActions = (s: SaleRow) => (
    <>
      <Show when={refunder() && s.paymentMethod && !s.ref && (s.returned ?? 0) < s.total}>
        <IconButton icon="undo" label={`Возврат по чеку #${s.id}`} onClick={() => setReturning(s.id)} />
      </Show>
      <Show when={!refunder() && watcher() && (s.returned ?? 0) > 0}>
        <IconButton icon="undo" label={`Возврат по чеку #${s.id} — подробности`} onClick={() => setReturning(s.id)} />
      </Show>
      <Show when={canDeleteSale(s)}>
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
            const r = await run(() => barApi.removeSale(s.id, { reason: c.reason }), { success: 'Продажа удалена' });
            if (r) done();
          }}
        />
      </Show>
    </>
  );

  /** Меню «⋯» на плитке товара */
  const productMenu = (p: Product): MenuItem[] => [
    ...(p.trackStock
      ? [{ label: watcher() ? 'История: приход, списание, пересчёт' : separate() ? 'Приход, выдача в бар, списание' : 'Приход, списание, пересчёт', icon: 'box' as const, onClick: () => setStockId(p.id) }]
      : []),
    ...(manager()
      ? [
          { label: 'Редактировать', icon: 'edit' as const, onClick: () => setEditing(p.id) },
          ...productActions().map((a) => ({ label: a.label(p), icon: a.icon, onClick: () => setOptionsFor({ action: a, productId: p.id }) })),
          {
            label: p.isActive ? 'Скрыть из продажи' : 'Удалить',
            icon: 'trash' as const,
            danger: true,
            onClick: async () => {
              const c = await confirm({ title: `Удалить «${p.name}»?`, message: 'Если товар уже продавался, он будет скрыт, история сохранится.', confirmText: 'Удалить', danger: true });
              if (!c.ok) return;
              await run(() => barApi.removeProduct(p.id), { success: 'Товар удалён' });
            },
          },
        ]
      : []),
  ];
  const closeEditing = () => {
    setEditing(null);
    setNewBarcode('');
  };

  return (
    <div style={{ 'padding-bottom': cart.count() ? '70px' : '0px' }}>
      <Toolbar updatedAt={products.updatedAt()} onRefresh={reloadAll}>
        <Show when={seller() && (list().some((p) => p.barcode) || shop())}>
          <Button tone="secondary" size="sm" icon="scan" onClick={() => setScanning(true)}>
            Сканер
          </Button>
        </Show>
        {/* Склад и возвраты: на компьютере — кнопками, на телефоне — в «Ещё», чтобы товары были на первом экране */}
        <Show
          when={desktop()}
          fallback={
            <>
              <Show when={shop()}>
                <ShopTools />
              </Show>
              <Show when={stockActions().length > 0}>
                <Menu label="Ещё" items={stockActions()} />
              </Show>
            </>
          }
        >
          <For each={stockActions()}>
            {(x) => (
              <Button tone="secondary" size="sm" icon={x.icon} onClick={x.onClick}>
                {x.label}
              </Button>
            )}
          </For>
          <Show when={shop()}>
            <ShopTools />
          </Show>
        </Show>
        <Show when={manager()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setEditing('new')}>
            Товар
          </Button>
        </Show>
      </Toolbar>
      <Show when={products.error()}>
        <ErrorState message={products.error()} onRetry={products.refresh} />
      </Show>

      <Show when={products.data() || !products.loading()} fallback={<Skeleton lines={6} />}>
        <Show
          when={list().length > 0}
          fallback={
            <EmptyState
              icon="box"
              title="Товаров нет"
              text={manager() ? 'Добавьте первый товар — он появится в продаже и на пульте.' : 'Попросите администратора добавить товары.'}
              action={
                manager() ? (
                  <Button tone="primary" icon="plus" onClick={() => setEditing('new')}>
                    Добавить товар
                  </Button>
                ) : undefined
              }
            />
          }
        >
          <ProductBrowser
            initialQuery={new URLSearchParams(location().search).get('q') ?? ''}
            products={manager() ? list() : sellable()}
            onEnter={onCode}
            cart={seller() ? cart.qty() : undefined}
            separate={separate()}
            lowFilter
            onPick={(p) => {
              if (seller() && p.isActive && p.forSale !== false) {
                if (p.byWeight) setWeighId(p.id);
                else if (canAdd(p, cart.qty()[p.id] ?? 0)) cart.add(p);
              } else if (manager()) setEditing(p.id);
            }}
            onMinus={seller() ? (p) => (p.byWeight ? cart.set(p, 0) : cart.add(p, -1)) : undefined}
            renderExtra={seller() || manager() ? (p) => <Menu label={p.name} items={productMenu(p)} /> : undefined}
          />
        </Show>
      </Show>

      <div class={sectionTitle}>
        <Icon name="receipt" size={20} /> Продажи за сегодня
        <Show when={saleRows().length > 0}>
          <span class="ml-1 text-[13px] font-semibold tracking-normal text-muted-foreground normal-case">
            {saleRows().length} {plural(saleRows().length, 'продажа', 'продажи', 'продаж')} на {formatUZS(saleRows().reduce((sum, x) => sum + x.total - (x.returned ?? 0), 0))}
          </span>
        </Show>
      </div>
      <Show when={sales.data() || !sales.loading()} fallback={<Skeleton lines={3} />}>
        <Show
          when={saleRows().length > 0}
          fallback={<EmptyState icon="receipt" title="Продаж пока нет" text={seller() ? 'Нажмите на товар — он попадёт в корзину; «−» на плитке убирает одну штуку.' : undefined} />}
        >
          <Show
            when={desktop()}
            fallback={
              <div class={cardList}>
                <For each={saleRows()}>
                  {(s) => (
                    <div {...cardItem()}>
                      <div class={itemMain}>
                        <div class={itemTitle}>{s.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}</div>
                        <div class={itemSub}>
                          {formatTime(s.createdAt)} · {s.createdBy}
                          {s.customerName ? ` · ${s.customerName}` : ''}
                        </div>
                      </div>
                      <div class={itemSide}>
                        <b class="tabular-nums">{formatUZS(s.total)}</b>
                        <SaleBadges s={s} />
                      </div>
                      {saleActions(s)}
                    </div>
                  )}
                </For>
              </div>
            }
          >
            {/* Компьютер: таблица — время, что продано, кто, оплата, сумма; одна строка на чек */}
            <DataTable
              rows={saleRows()}
              rowKey={(x) => x.id}
              caption="Продажи за сегодня"
              columns={[
                { key: 't', title: 'Время', width: '80px', render: (x) => <span class="tabular-nums">{formatTime(x.createdAt)}</span> },
                { key: 'i', title: 'Что продано', render: (x) => <span class="[overflow-wrap:anywhere]">{x.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ') || '—'}</span> },
                {
                  key: 'w',
                  title: 'Кто',
                  width: '200px',
                  render: (x) => (
                    <span class="text-muted-foreground">
                      {x.createdBy}
                      {x.customerName ? ` · ${x.customerName}` : ''}
                    </span>
                  ),
                },
                { key: 'p', title: 'Оплата', width: '190px', render: (x) => <SaleBadges s={x} start /> },
                { key: 's', title: 'Сумма', align: 'right', width: '130px', render: (x) => <b class="whitespace-nowrap tabular-nums">{formatUZS(x.total)}</b> },
                { key: 'a', title: '', align: 'right', width: '96px', render: (x) => <span class="inline-flex">{saleActions(x)}</span> },
              ]}
            />
          </Show>
        </Show>
      </Show>

      <Show when={seller() && cart.count() > 0}>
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
            done();
          }}
        />
      </Show>
      <Show when={optionsFor() && byId().get(optionsFor()!.productId)}>
        <ScreenPart
          load={optionsFor()!.action.load}
          props={{
            get product() {
              return byId().get(optionsFor()!.productId)!;
            },
            onClose: () => setOptionsFor(null),
            onDone: () => setOptionsFor(null),
          }}
        />
      </Show>
      <Show when={suppliersOpen()}>
        <SuppliersSheet onClose={() => setSuppliersOpen(false)} />
      </Show>
      <Show when={returning()} keyed>
        {(r) => (
          <ReturnSheet
            saleId={r === true ? undefined : r}
            readOnly={!refunder()}
            onClose={() => setReturning(null)}
            onDone={() => {
              setReturning(null);
              done();
            }}
          />
        )}
      </Show>
      <Show when={weighProduct()}>
        {(w) => (
          <WeightSheet
            product={w()}
            current={cart.qty()[w().id] ?? 0}
            onClose={() => setWeighId(null)}
            onDone={(g) => {
              cart.set(w(), g);
              setWeighId(null);
            }}
          />
        )}
      </Show>
      <Show when={scanning()}>
        <BarcodeScanner continuous onScan={(c) => void onCode(c)} onClose={() => setScanning(false)} />
      </Show>
      <Show when={receipt()}>
        <ReceiptSheet
          products={list()}
          onHistory={() => {
            setReceipt(false);
            setReceipts(true);
          }}
          onClose={() => setReceipt(false)}
          onDone={() => {
            setReceipt(false);
            done();
          }}
        />
      </Show>
      <Show when={receipts()}>
        <ReceiptsSheet onClose={() => setReceipts(false)} />
      </Show>
      <Show when={overview()}>
        <StockOverviewSheet products={list().filter((p) => p.trackStock)} separate={separate()} onPick={(p) => setStockId(p.id)} onClose={() => setOverview(false)} />
      </Show>
      <Show when={editing() === 'new' || editProduct()}>
        <ProductSheet
          product={editProduct() ?? null}
          categories={categories()}
          products={list()}
          initialBarcode={editing() === 'new' ? newBarcode() : ''}
          onClose={closeEditing}
          onDone={() => {
            closeEditing();
            done();
          }}
        />
      </Show>
      <Show when={stockProduct()}>
        {(p) => (
          <StockSheet
            product={p()}
            separate={separate()}
            readOnly={watcher()}
            onClose={() => setStockId(null)}
            onDone={() => {
              setStockId(null);
              done();
            }}
          />
        )}
      </Show>
    </div>
  );
}

/** Оплата чека: способ (или «на столе»), возврат */
function SaleBadges(props: { s: SaleRow; start?: boolean }) {
  return (
    <span class={`inline-flex flex-wrap items-center gap-1 ${props.start ? 'justify-start' : 'justify-end'}`}>
      <Show when={(props.s.returned ?? 0) > 0}>
        <Badge tone="warning">возврат {formatUZS(props.s.returned!)}</Badge>
      </Show>
      <Show
        when={props.s.paymentMethod}
        fallback={
          <Badge tone="accent" icon="clock">
            на {props.s.refLabel ?? 'чеке'}
          </Badge>
        }
      >
        <Badge tone={props.s.paymentMethod === 'debt' ? 'warning' : props.s.paymentMethod === 'card' ? 'info' : 'success'}>
          {props.s.ref ? `${props.s.refLabel ?? 'стол'} · ` : ''}
          {methodLabel(props.s.paymentMethod!)}
        </Badge>
      </Show>
    </span>
  );
}
