import { useNavigate, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from '../../shared/auth';
import { useBarcodeWedge, usePolling } from '../../shared/hooks';
import { formatTime, formatUZS, itemQtyLabel, kgText, methodLabel } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, IconButton, Menu, Skeleton, Toolbar, cardItem, cardList, cartBar, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useToast, sectionTitle } from '../../shared/ui';
import type { BusinessSettings } from '../settings';
import type { Product, SaleRow } from '../catalog';
import type { Station } from '../../industries/club/stations';
import ProductBrowser from './components/ProductBrowser';
import { canAdd, useBarCart } from './bar.cart';
import { CheckoutSheet, stationsApi } from '../../industries/club/stations';
import { ProductSheet, StockSheet } from './components/ProductSheets';
import StockOverviewSheet from './components/StockOverviewSheet';
import BarcodeScanner from './components/BarcodeScanner';
import WeightSheet from './components/WeightSheet';
import ReturnSheet from './components/ReturnSheet';
import SuppliersSheet from './components/SuppliersSheet';

import ReceiptSheet, { ReceiptsSheet } from './components/ReceiptSheet';
import ShopTools from './components/ShopTools';
import { useIndustry } from '../../shared/industry';
import { DishOptionsEditor } from '../../industries/cafe';
import * as barApi from './bar.api';
import { settingsApi } from '../settings';

export default function BarPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, can, hasModule } = useAuth();
  const { refresh: refreshSummary } = useSummary();
  const confirm = useConfirm();
  const { run } = useAction();
  const products = usePolling(() => barApi.listProducts<Product[]>(), 30000);
  const sales = usePolling(() => barApi.listSales<SaleRow[]>(), 30000);
  // Столы нужны только для «на стол» — без модуля точек (салон, магазин) не запрашиваем
  const withStations = hasModule('stations');
  const stations = usePolling(() => (withStations ? stationsApi.listStations<Station[]>() : Promise.resolve([] as Station[])), 30000, [withStations]);
  const settings = usePolling(() => settingsApi.getBusiness<BusinessSettings>(), 0);
  // Склад отдельно от бара (настройка клуба): продают только с бара, на бар выдают со склада
  const separate = !!settings.data?.separateWarehouse;
  const [overview, setOverview] = useState(false);
  const cart = useBarCart();
  const [checkout, setCheckout] = useState(false);
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [stock, setStock] = useState<Product | null>(null);
  const [scanning, setScanning] = useState(false);
  const [receipt, setReceipt] = useState(false);
  const [receipts, setReceipts] = useState(false);
  const [newBarcode, setNewBarcode] = useState('');
  const [optionsFor, setOptionsFor] = useState<Product | null>(null);
  // Товар на вес: окно ввода веса
  const [weighFor, setWeighFor] = useState<Product | null>(null);
  // Возврат товара: true — найти чек, число — сразу этот чек
  const [returning, setReturning] = useState<number | true | null>(null);
  const refunder = can('sales.refund');
  // Владелец товар не двигает и возвраты не оформляет — только смотрит историю
  const watcher = user?.role === 'owner';
  const [suppliersOpen, setSuppliersOpen] = useState(false);
  const seesSuppliers = can('bar.manage') || can('expenses.manage') || can('reports.view');
  const toast = useToast();
  const shop = useIndustry() === 'shop';

  const reloadAll = async () => {
    await Promise.all([products.refresh(), sales.refresh(), stations.refresh(), settings.refresh(), refreshSummary()]);
  };
  usePageRefresh(reloadAll);

  const list = products.data ?? [];
  // Сырьё для техкарт на складе есть, но отдельно не продаётся
  const sellable = list.filter((p) => p.isActive && p.forSale !== false);
  const seller = can('bar.sell');
  const manager = can('bar.manage');
  const { count } = cart;
  // Корзина могла пролежать: подтягиваем свежие цены и остатки
  useEffect(() => {
    if (products.data) cart.sync(products.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products.data]);
  const categories = [...new Set(list.map((p) => p.category))];

  /** Штрихкод (камера, сканер-клавиатура или ввод в поиске): товар — в корзину; нового — завести */
  const onCode = (code: string): boolean => {
    const p = sellable.find((x) => x.barcode && x.barcode === code);
    // Весовой штрихкод с этикетки весов (EAN-13 на «2»): первые 7 цифр — код товара в весах, следующие 5 — вес в граммах
    if (!p && /^2\d{12}$/.test(code)) {
      const w = sellable.find((x) => x.byWeight && x.barcode === code.slice(0, 7));
      const grams = Number(code.slice(7, 12));
      if (w && seller && grams > 0) {
        const have = cart.qty[w.id] ?? 0;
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
    if (p && seller && p.byWeight) {
      setScanning(false);
      setWeighFor(p);
      return true;
    }
    if (p && seller) {
      if (canAdd(p, cart.qty[p.id] ?? 0)) {
        cart.add(p);
        toast.success(`${p.name} — в корзине`);
      } else toast.error(`${p.name}: больше нет в наличии`);
      return true;
    }
    if (p) return false;
    if (manager) {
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
  useBarcodeWedge((code) => void onCode(code), seller || manager);

  const canDeleteSale = (s: SaleRow) =>
    s.editable && (can('session.void') || (seller && s.createdById === user?.id && Date.now() - new Date(s.createdAt).getTime() <= 5 * 60 * 1000));

  return (
    <div style={{ paddingBottom: count ? 70 : 0 }}>
      <Toolbar updatedAt={products.updatedAt} onRefresh={reloadAll}>
        {seller && (list.some((p) => p.barcode) || shop) && (
          <Button tone="secondary" size="sm" icon="scan" onClick={() => setScanning(true)}>
            Сканер
          </Button>
        )}
        {(seller || manager) && list.length > 0 && (watcher ? (
          <Button tone="secondary" size="sm" icon="history" onClick={() => setReceipts(true)}>
            Приходы
          </Button>
        ) : (
          <Button tone="secondary" size="sm" icon="plus" onClick={() => setReceipt(true)}>
            Приход
          </Button>
        ))}
        {(seller || manager) && list.some((p) => p.trackStock) && (
          <Button tone="secondary" size="sm" icon="box" onClick={() => setOverview(true)}>
            {separate ? 'Склад и бар' : 'Остатки'}
          </Button>
        )}
        {(seller || manager) && list.some((p) => p.trackStock) && (
          <Button tone="secondary" size="sm" icon="check" onClick={() => navigate('/stock-count')}>
            Ревизия
          </Button>
        )}
        {shop && <ShopTools />}
        {seesSuppliers && list.length > 0 && (
          <Button tone="secondary" size="sm" icon="truck" onClick={() => setSuppliersOpen(true)}>
            Поставщики
          </Button>
        )}
        {refunder && list.length > 0 && (
          <Button tone="secondary" size="sm" icon="undo" onClick={() => setReturning(true)}>
            Возврат
          </Button>
        )}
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
          onEnter={onCode}
          cart={seller ? cart.qty : undefined}
          separate={separate}
          lowFilter
          onPick={(p) => {
            if (seller && p.isActive && p.forSale !== false) {
              if (p.byWeight) setWeighFor(p);
              else if (canAdd(p, cart.qty[p.id] ?? 0)) cart.add(p);
            } else if (manager) setEditing(p);
          }}
          onMinus={seller ? (p) => (p.byWeight ? cart.set(p, 0) : cart.add(p, -1)) : undefined}
          renderExtra={
            seller || manager
              ? (p) => (
                  <Menu
                    label={p.name}
                    items={[
                      ...(p.trackStock
                        ? [{ label: watcher ? 'История: приход, списание, пересчёт' : separate ? 'Приход, выдача в бар, списание' : 'Приход, списание, пересчёт', icon: 'box' as const, onClick: () => setStock(p) }]
                        : []),
                      ...(manager
                        ? [
                            { label: 'Редактировать', icon: 'edit' as const, onClick: () => setEditing(p) },
                            // Кафе: размер, мясо, добавки — со своей ценой
                            ...(hasModule('cafe') ? [{ label: p.options?.length ? `Варианты и добавки (${p.options.length})` : 'Варианты и добавки', icon: 'tag' as const, onClick: () => setOptionsFor(p) }] : []),
                            {
                              label: p.isActive ? 'Скрыть из продажи' : 'Удалить',
                              icon: 'trash' as const,
                              danger: true,
                              onClick: async () => {
                                const c = await confirm({ title: `Удалить «${p.name}»?`, message: 'Если товар уже продавался, он будет скрыт, история сохранится.', confirmText: 'Удалить', danger: true });
                                if (!c.ok) return;
                                const r = await run(() => barApi.removeProduct(p.id), { success: 'Товар удалён' });
                                if (r) products.refresh();
                              },
                            },
                          ]
                        : []),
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
        <EmptyState icon="receipt" title="Продаж пока нет" text={seller ? 'Нажмите на товар — он попадёт в корзину; «−» на плитке убирает одну штуку.' : undefined} />
      ) : (
        <div className={cardList}>
          {(sales.data ?? []).map((s) => (
            <div {...cardItem()} key={s.id}>
              <div className={itemMain}>
                <div className={itemTitle}>{s.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}</div>
                <div className={itemSub}>
                  {formatTime(s.createdAt)} · {s.createdBy}
                  {s.customerName ? ` · ${s.customerName}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(s.total)}</b>
                {(s.returned ?? 0) > 0 && <Badge tone="warning">возврат {formatUZS(s.returned!)}</Badge>}
                {s.paymentMethod ? (
                  <Badge tone={s.paymentMethod === 'debt' ? 'warning' : s.paymentMethod === 'card' ? 'info' : 'success'}>
                    {s.sessionId ? `${s.stationName ?? 'стол'} · ` : ''}
                    {methodLabel(s.paymentMethod)}
                  </Badge>
                ) : (
                  <Badge tone="accent" icon="clock">на {s.stationName ?? 'столе'}</Badge>
                )}
              </div>
              {refunder && s.paymentMethod && !s.sessionId && (s.returned ?? 0) < s.total && (
                <IconButton icon="undo" label={`Возврат по чеку #${s.id}`} onClick={() => setReturning(s.id)} />
              )}
              {!refunder && watcher && (s.returned ?? 0) > 0 && (
                <IconButton icon="undo" label={`Возврат по чеку #${s.id} — подробности`} onClick={() => setReturning(s.id)} />
              )}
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
                    const r = await run(() => barApi.removeSale(s.id, { reason: c.reason }), { success: 'Продажа удалена' });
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
            <b>{formatUZS(cart.total)}</b>
          </Button>
        </div>
      )}

      {checkout && (
        <CheckoutSheet
          stations={stations.data ?? []}
          onClose={() => setCheckout(false)}
          onDone={() => {
            setCheckout(false);
            reloadAll();
          }}
        />
      )}
      {optionsFor && (
        <DishOptionsEditor
          product={optionsFor}
          onClose={() => setOptionsFor(null)}
          onDone={() => {
            setOptionsFor(null);
            products.refresh();
          }}
        />
      )}
      {suppliersOpen && <SuppliersSheet onClose={() => setSuppliersOpen(false)} />}
      {returning !== null && (
        <ReturnSheet
          saleId={returning === true ? undefined : returning}
          readOnly={!refunder}
          onClose={() => setReturning(null)}
          onDone={() => {
            setReturning(null);
            reloadAll();
          }}
        />
      )}
      {weighFor && (
        <WeightSheet
          product={weighFor}
          current={cart.qty[weighFor.id] ?? 0}
          onClose={() => setWeighFor(null)}
          onDone={(g) => {
            cart.set(weighFor, g);
            setWeighFor(null);
          }}
        />
      )}
      {scanning && <BarcodeScanner continuous onScan={(c) => void onCode(c)} onClose={() => setScanning(false)} />}
      {receipt && (
        <ReceiptSheet
          products={list}
          onHistory={() => {
            setReceipt(false);
            setReceipts(true);
          }}
          onClose={() => setReceipt(false)}
          onDone={() => {
            setReceipt(false);
            reloadAll();
          }}
        />
      )}
      {receipts && <ReceiptsSheet onClose={() => setReceipts(false)} />}
      {overview && (
        <StockOverviewSheet
          products={list.filter((p) => p.trackStock)}
          separate={separate}
          onPick={(p) => setStock(p)}
          onClose={() => setOverview(false)}
        />
      )}
      {editing && (
        <ProductSheet
          product={editing === 'new' ? null : editing}
          categories={categories}
          products={list}
          initialBarcode={editing === 'new' ? newBarcode : ''}
          onClose={() => {
            setEditing(null);
            setNewBarcode('');
          }}
          onDone={() => {
            setEditing(null);
            setNewBarcode('');
            reloadAll();
          }}
        />
      )}
      {stock && (
        <StockSheet
          product={stock}
          separate={separate}
          readOnly={watcher}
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
