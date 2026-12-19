/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show } from 'solid-js';
import { formatDateTime, formatUZS, plural } from '../../shared/format';
import type { Product } from '../catalog/catalog.types';
import { KpiCard } from '../reports/components/KpiCard.solid';
import * as settingsApi from '../settings/settings.api';
import type { BusinessSettings } from '../settings/settings.types';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery } from '../../solid/shared/hooks';
import { useLocation, useNavigate } from '../../solid/shared/router';
import { usePageRefresh } from '../../solid/shared/summary';
import { Card, Input, NativeSelect } from '../../solid/components/ui/parts.solid';
import {
  Badge,
  Button,
  Chips,
  EmptyState,
  ErrorState,
  Field,
  SearchBox,
  Segmented,
  Sheet,
  SheetActions,
  Skeleton,
  Toolbar,
  cardItem,
  cardList,
  itemMain,
  itemSide,
  itemSub,
  itemTitle,
  useAction,
  useConfirm,
  useToast,
} from '../../solid/shared/ui';
import BarcodeScanner from './components/BarcodeScanner.solid';
import CountRow from './components/CountRow.solid';
import { diffCost, itemDiff, placeName } from './bar.count';
import type { StockCount, StockCountDetail, StockCountItem } from './bar.types';
import * as barApi from './bar.api';

function StatusBadge(props: { c: StockCount }) {
  return (
    <Show when={props.c.status !== 'open'} fallback={<Badge tone="warning">идёт</Badge>}>
      <Show when={props.c.status === 'done'} fallback={<Badge>отменена</Badge>}>
        <Badge tone="success">проведена</Badge>
      </Show>
    </Show>
  );
}

/** Начать ревизию: где считаем и, при желании, одну категорию */
function StartSheet(props: { separate: boolean; categories: string[]; onClose: () => void; onStarted: (id: number) => void }) {
  const { run, pending } = useAction();
  const [location, setLocation] = createSignal<'bar' | 'warehouse'>('bar');
  const [category, setCategory] = createSignal('');
  const [note, setNote] = createSignal('');
  async function submit() {
    const r = await run(() => barApi.startCount<StockCountDetail>({ location: location(), category: category(), note: note().trim() }), { success: 'Ревизия начата' });
    if (r) props.onStarted(r.id);
  }
  return (
    <Sheet title="Новая ревизия" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Начать" onPrimary={submit} loading={pending()} />}>
      <p class="text-[14px] text-muted-foreground">
        В ревизию попадут товары на учёте остатка. Считать можно в несколько заходов и с разных телефонов — продажи во время ревизии итог не исказят.
      </p>
      <Show when={props.separate}>
        <Field label="Где считаем">
          <Segmented
            block
            value={location()}
            onChange={setLocation}
            options={[
              { value: 'bar', label: 'Бар (витрина)' },
              { value: 'warehouse', label: 'Склад' },
            ]}
          />
        </Field>
      </Show>
      <Field label="Категория" hint="Пусто — все товары. Удобно считать по частям: сегодня напитки, завтра бакалея">
        <NativeSelect value={category()} onChange={(e) => setCategory(e.currentTarget.value)}>
          <option value="">Все категории</option>
          <For each={props.categories}>{(c) => <option value={c}>{c}</option>}</For>
        </NativeSelect>
      </Field>
      <Field label="Заметка">
        <Input type="text" value={note()} maxLength={200} placeholder="Например: конец месяца" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

/** Список ревизий: открытые сверху, у проведённых — недостача и излишек. Ревизию, начатую на другом телефоне, видно сразу */
function CountList(props: { onOpen: (id: number) => void; bindRefresh: (fn: () => Promise<void>) => void }) {
  const { user, can } = useAuth();
  const counts = createLiveQuery({ fetch: () => barApi.listCounts<StockCount[]>(), topics: ['products'], pollMs: 30000 });
  const products = createLiveQuery({ fetch: () => barApi.listProducts<Product[]>(), topics: ['products'] });
  const settings = createLiveQuery({ fetch: () => settingsApi.getBusiness<BusinessSettings>(), topics: ['settings'] });
  props.bindRefresh(() => counts.refresh());
  const [starting, setStarting] = createSignal(false);
  // Владелец товар не двигает — ревизии смотрит, но не начинает
  const counter = () => user()?.role !== 'owner' && (can('bar.sell') || can('bar.manage'));
  const categories = createMemo(() =>
    [...new Set((products.data() ?? []).filter((p) => p.trackStock && !p.recipe).map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru')),
  );
  const list = () => counts.data() ?? [];

  return (
    <div class="flex w-full flex-col gap-3">
      <Toolbar updatedAt={counts.updatedAt()} onRefresh={counts.refresh}>
        <Show when={counter()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setStarting(true)}>
            Начать ревизию
          </Button>
        </Show>
      </Toolbar>
      <p class="text-[14px] text-muted-foreground">Пересчитайте полки, сверьте с системой и проведите недостачи и излишки одним действием. Считает кассир, проводит администратор.</p>
      <Show when={counts.error()}>
        <ErrorState message={counts.error()} onRetry={counts.refresh} />
      </Show>
      <Show when={counts.data() || !counts.loading()} fallback={<Skeleton lines={4} />}>
        <Show when={list().length > 0} fallback={<EmptyState icon="box" title="Ревизий ещё не было" text={counter() ? 'Начните первую — система подставит все товары на учёте остатка.' : undefined} />}>
          <div class={cardList}>
            <For each={list()}>
              {(c) => (
                <button type="button" {...cardItem({ button: true })} onClick={() => props.onOpen(c.id)}>
                  <div class={itemMain}>
                    <div class={itemTitle}>
                      Ревизия №{c.id} · {placeName(c.location)}
                      {c.category ? ` · ${c.category}` : ''}
                    </div>
                    <div class={itemSub}>
                      {formatDateTime(c.createdAt)}
                      {c.createdBy ? ` · начал ${c.createdBy}` : ''}
                      {c.closedBy && c.status === 'done' ? ` · провёл ${c.closedBy}` : ''}
                      {c.note ? ` · ${c.note}` : ''}
                    </div>
                    <div class={itemSub}>
                      посчитано {c.countedItems} из {c.itemsTotal}
                      {c.status === 'done' ? ` · расхождений ${c.changedItems}` : ''}
                    </div>
                  </div>
                  <div class={itemSide}>
                    <StatusBadge c={c} />
                    <Show when={c.status === 'done' && (c.shortageCost > 0 || c.surplusCost > 0)}>
                      <span class="text-right text-[13px] tabular-nums">
                        <Show when={c.shortageCost > 0}>
                          <span class="block text-money-out">−{formatUZS(c.shortageCost)}</span>
                        </Show>
                        <Show when={c.surplusCost > 0}>
                          <span class="block text-money-debt">+{formatUZS(c.surplusCost)}</span>
                        </Show>
                      </span>
                    </Show>
                  </div>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={starting()}>
        <StartSheet
          separate={!!settings.data()?.separateWarehouse}
          categories={categories()}
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            props.onOpen(id);
          }}
        />
      </Show>
    </div>
  );
}

type Filter = 'all' | 'todo' | 'diff';

/**
 * Одна ревизия: подсчёт товаров, итог по ходу, проведение. Живые данные: считают с нескольких телефонов — насчитанное
 * другим появляется в строке сразу, итоги (посчитано, расхождения, недостача) пересчитываются; провели или отменили
 * на другом устройстве — поля закрываются сами.
 */
function CountView(props: { id: number; onBack: () => void; bindRefresh: (fn: () => Promise<void>) => void }) {
  const { user, can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const data = createLiveQuery({ fetch: () => barApi.getCount<StockCountDetail>(props.id), topics: ['products'], key: 'productId' });
  props.bindRefresh(() => data.refresh());
  const [q, setQ] = createSignal('');
  const [filter, setFilter] = createSignal<Filter>('all');
  const [scanning, setScanning] = createSignal(false);
  const [focusId, setFocusId] = createSignal<number | null>(null);
  const c = data.data;
  const rows = () => c()?.items ?? [];
  const open = () => c()?.status === 'open';
  const editable = () => open() && user()?.role !== 'owner' && (can('bar.sell') || can('bar.manage'));
  const approver = () => open() && user()?.role !== 'owner' && can('bar.manage');

  const counted = createMemo(() => rows().filter((r) => r.countedQty !== null));
  const diffs = createMemo(() => rows().filter((r) => (itemDiff(r) ?? 0) !== 0));
  const shortage = () => diffs().reduce((s, r) => s + Math.max(0, -diffCost(r, itemDiff(r)!)), 0);
  const surplus = () => diffs().reduce((s, r) => s + Math.max(0, diffCost(r, itemDiff(r)!)), 0);

  const shown = createMemo(() => {
    const needle = q().trim().toLowerCase();
    const f = filter();
    return rows().filter(
      (r) =>
        (f === 'all' || (f === 'todo' ? r.countedQty === null : (itemDiff(r) ?? 0) !== 0)) &&
        (!needle || r.name.toLowerCase().includes(needle) || r.barcode === q().trim() || r.category.toLowerCase().includes(needle)),
    );
  });

  const save = async (it: StockCountItem, qty: number | null) => {
    try {
      const r = await barApi.setCountItem<{ countedQty: number | null; expectedQty: number | null }>(props.id, it.productId, { countedQty: qty });
      const cur = c();
      if (cur)
        data.setData({
          ...cur,
          items: cur.items.map((x) => (x.productId === it.productId ? { ...x, countedQty: r.countedQty, expectedQty: r.expectedQty, countedBy: qty === null ? null : user()?.fullName || user()?.username || null } : x)),
        });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Не удалось сохранить');
    }
  };

  async function finish() {
    const ok = await confirm({
      title: `Провести ревизию №${props.id}?`,
      message: `Посчитано ${counted().length} из ${rows().length}. Расхождений ${diffs().length}: недостача ${formatUZS(shortage())}, излишек ${formatUZS(surplus())}. Остатки посчитанных товаров станут фактическими, непосчитанные не изменятся.`,
      confirmText: 'Провести',
    });
    if (!ok.ok) return;
    const r = await run(() => barApi.finishCount<StockCountDetail>(props.id), { success: 'Ревизия проведена' });
    if (r) void data.refresh();
  }
  async function cancel() {
    const ok = await confirm({ title: `Отменить ревизию №${props.id}?`, message: 'Остатки не изменятся, подсчёт сохранится в истории.', confirmText: 'Отменить ревизию', danger: true });
    if (!ok.ok) return;
    const r = await run(() => barApi.cancelCount(props.id), { success: 'Ревизия отменена' });
    if (r) void data.refresh();
  }

  return (
    <div class="flex w-full flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <Button tone="ghost" size="sm" icon="chevronLeft" onClick={props.onBack}>
          Все ревизии
        </Button>
        <Show when={c()}>
          {(cc) => (
            <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <b class="font-heading text-[16px]">
                Ревизия №{cc().id} · {placeName(cc().location)}
                {cc().category ? ` · ${cc().category}` : ''}
              </b>
              <StatusBadge c={cc()} />
            </div>
          )}
        </Show>
      </div>
      <Show when={data.error()}>
        <ErrorState message={data.error()} onRetry={data.refresh} />
      </Show>
      <Show when={c()} fallback={<Show when={data.loading()}>{<Skeleton lines={8} />}</Show>}>
        {(cc) => (
          <>
            <div class="grid grid-cols-2 gap-2.5 min-[900px]:grid-cols-4">
              <KpiCard
                icon="box"
                label="Посчитано"
                value={`${counted().length} из ${rows().length}`}
                footnote={rows().length - counted().length ? `${open() ? 'осталось' : 'не считали'} ${rows().length - counted().length}` : 'всё посчитано'}
              />
              <KpiCard icon="alert" label="Расхождения" value={diffs().length} footnote={`${plural(diffs().length, 'товар', 'товара', 'товаров')}`} />
              <KpiCard icon="minus" tone={shortage() ? 'out' : undefined} label="Недостача" value={formatUZS(shortage())} footnote="по цене закупки" />
              <KpiCard icon="plus" tone={surplus() ? 'debt' : undefined} label="Излишек" value={formatUZS(surplus())} footnote="по цене закупки" />
            </div>
            <div class="text-[13px] text-muted-foreground">
              Начата {formatDateTime(cc().createdAt)}
              {cc().createdBy ? ` · ${cc().createdBy}` : ''}
              {cc().closedAt ? ` · ${cc().status === 'done' ? 'проведена' : 'отменена'} ${formatDateTime(cc().closedAt!)}${cc().closedBy ? ` · ${cc().closedBy}` : ''}` : ''}
              {cc().note ? ` · ${cc().note}` : ''}
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <SearchBox class="min-w-[220px] flex-1" placeholder="Название, категория или штрихкод" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Поиск товара в ревизии" />
              <Show when={editable()}>
                <Button tone="secondary" icon="scan" onClick={() => setScanning(true)}>
                  Сканер
                </Button>
              </Show>
            </div>
            <Chips
              value={filter()}
              onChange={setFilter}
              options={[
                { value: 'all', label: `Все · ${rows().length}` },
                ...(open() ? [{ value: 'todo' as const, label: `Не посчитано · ${rows().length - counted().length}` }] : []),
                { value: 'diff', label: `Расхождения · ${diffs().length}`, tone: diffs().length ? ('warning' as const) : undefined },
              ]}
            />

            <Show when={shown().length > 0} fallback={<EmptyState icon="search" title={filter() === 'todo' ? 'Всё посчитано' : 'Ничего не нашлось'} />}>
              <Card class="gap-0 overflow-hidden p-0">
                <For each={shown()}>{(it) => <CountRow it={it} editable={editable()} focus={focusId() === it.productId} onSave={(qty) => save(it, qty)} />}</For>
              </Card>
            </Show>

            <Show when={open()}>
              <div class="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
                <Show when={approver()} fallback={<span class="text-[14px] text-muted-foreground">Посчитанное сохраняется сразу. Провести ревизию может администратор.</span>}>
                  <Button tone="ghost" onClick={cancel} disabled={pending()}>
                    Отменить ревизию
                  </Button>
                  <Button tone="primary" class="ml-auto" onClick={finish} loading={pending()} disabled={!counted().length}>
                    Провести ревизию
                  </Button>
                </Show>
              </div>
            </Show>
          </>
        )}
      </Show>
      <Show when={scanning()}>
        <BarcodeScanner
          title="Сканер: найти товар"
          onScan={(code) => {
            const it = rows().find((r) => r.barcode && r.barcode === code);
            setScanning(false);
            if (!it) {
              toast.error(`Товара со штрихкодом ${code} нет в этой ревизии`);
              return;
            }
            setFilter('all');
            setQ(it.name);
            // Тот же товар второй раз подряд — курсор снова в его поле
            setFocusId(null);
            setFocusId(it.productId);
          }}
          onClose={() => setScanning(false)}
        />
      </Show>
    </div>
  );
}

/**
 * Ревизия склада (как bar.count.page.tsx): список ревизий или одна ревизия (?id=). Темы живых данных — products
 * (адреса ревизий — /api/products/counts): насчитанное, начатые и проведённые ревизии видны на всех телефонах сразу.
 */
export default function StockCountPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const id = createMemo(() => Number(new URLSearchParams(location().search).get('id')) || null);
  let refresh: (() => Promise<void>) | null = null;
  const bindRefresh = (fn: () => Promise<void>) => (refresh = fn);
  usePageRefresh(() => refresh?.());
  return (
    <Show when={id()} keyed fallback={<CountList onOpen={(n) => navigate(`${location().pathname}?id=${n}`)} bindRefresh={bindRefresh} />}>
      {(n) => <CountView id={n} onBack={() => navigate(location().pathname)} bindRefresh={bindRefresh} />}
    </Show>
  );
}
