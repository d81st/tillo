import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../shared/auth';
import { formatDateTime, formatUZS, plural } from '../../shared/format';
import { usePolling } from '../../shared/hooks';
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
} from '../../shared/ui';
import { KpiCard } from '../reports';
import { settingsApi, type BusinessSettings } from '../settings';
import type { Product } from '../catalog';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import BarcodeScanner from './components/BarcodeScanner';
import CountRow, { diffCost, itemDiff } from './components/CountRow';
import type { StockCount, StockCountDetail, StockCountItem } from './bar.types';
import * as barApi from './bar.api';

const placeName = (loc: StockCount['location']) => (loc === 'bar' ? 'бар' : 'склад');

function StatusBadge({ c }: { c: StockCount }) {
  if (c.status === 'open') return <Badge tone="warning">идёт</Badge>;
  if (c.status === 'done') return <Badge tone="success">проведена</Badge>;
  return <Badge>отменена</Badge>;
}

/** Начать ревизию: где считаем и, при желании, одну категорию */
function StartSheet({ separate, categories, onClose, onStarted }: { separate: boolean; categories: string[]; onClose: () => void; onStarted: (id: number) => void }) {
  const { run, pending } = useAction();
  const [location, setLocation] = useState<'bar' | 'warehouse'>('bar');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  async function submit() {
    const r = await run(() => barApi.startCount<StockCountDetail>({ location, category, note: note.trim() }), { success: 'Ревизия начата' });
    if (r) onStarted(r.id);
  }
  return (
    <Sheet title="Новая ревизия" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Начать" onPrimary={submit} loading={pending} />}>
      <p className="text-[14px] text-muted-foreground">
        В ревизию попадут товары на учёте остатка. Считать можно в несколько заходов и с разных телефонов — продажи во время ревизии итог не исказят.
      </p>
      {separate && (
        <Field label="Где считаем">
          <Segmented block value={location} onChange={setLocation} options={[{ value: 'bar', label: 'Бар (витрина)' }, { value: 'warehouse', label: 'Склад' }]} />
        </Field>
      )}
      <Field label="Категория" hint="Пусто — все товары. Удобно считать по частям: сегодня напитки, завтра бакалея">
        <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Все категории</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Заметка">
        <Input type="text" value={note} maxLength={200} placeholder="Например: конец месяца" onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/** Список ревизий: открытые сверху, у проведённых — недостача и излишек */
function CountList({ onOpen }: { onOpen: (id: number) => void }) {
  const { user, can } = useAuth();
  const counts = usePolling(() => barApi.listCounts<StockCount[]>(), 30000);
  const products = usePolling(() => barApi.listProducts<Product[]>(), 0);
  const settings = usePolling(() => settingsApi.getBusiness<BusinessSettings>(), 0);
  const [starting, setStarting] = useState(false);
  // Владелец товар не двигает — ревизии смотрит, но не начинает
  const counter = user?.role !== 'owner' && (can('bar.sell') || can('bar.manage'));
  const categories = [...new Set((products.data ?? []).filter((p) => p.trackStock && !p.recipe).map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
  const list = counts.data ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3">
      <Toolbar updatedAt={counts.updatedAt} onRefresh={counts.refresh}>
        {counter && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setStarting(true)}>
            Начать ревизию
          </Button>
        )}
      </Toolbar>
      <p className="text-[14px] text-muted-foreground">
        Пересчитайте полки, сверьте с системой и проведите недостачи и излишки одним действием. Считает кассир, проводит администратор.
      </p>
      {counts.error && <ErrorState message={counts.error} onRetry={counts.refresh} />}
      {counts.loading && !counts.data ? (
        <Skeleton lines={4} />
      ) : list.length === 0 ? (
        <EmptyState icon="box" title="Ревизий ещё не было" text={counter ? 'Начните первую — система подставит все товары на учёте остатка.' : undefined} />
      ) : (
        <div className={cardList}>
          {list.map((c) => (
            <button key={c.id} type="button" {...cardItem({ button: true })} onClick={() => onOpen(c.id)}>
              <div className={itemMain}>
                <div className={itemTitle}>
                  Ревизия №{c.id} · {placeName(c.location)}
                  {c.category ? ` · ${c.category}` : ''}
                </div>
                <div className={itemSub}>
                  {formatDateTime(c.createdAt)}
                  {c.createdBy ? ` · начал ${c.createdBy}` : ''}
                  {c.closedBy && c.status === 'done' ? ` · провёл ${c.closedBy}` : ''}
                  {c.note ? ` · ${c.note}` : ''}
                </div>
                <div className={itemSub}>
                  посчитано {c.countedItems} из {c.itemsTotal}
                  {c.status === 'done' ? ` · расхождений ${c.changedItems}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <StatusBadge c={c} />
                {c.status === 'done' && (c.shortageCost > 0 || c.surplusCost > 0) && (
                  <span className="text-right text-[13px] tabular-nums">
                    {c.shortageCost > 0 && <span className="block text-money-out">−{formatUZS(c.shortageCost)}</span>}
                    {c.surplusCost > 0 && <span className="block text-money-debt">+{formatUZS(c.surplusCost)}</span>}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
      {starting && (
        <StartSheet
          separate={!!settings.data?.separateWarehouse}
          categories={categories}
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            counts.refresh();
            onOpen(id);
          }}
        />
      )}
    </div>
  );
}

type Filter = 'all' | 'todo' | 'diff';

/** Одна ревизия: подсчёт товаров, итог по ходу, проведение */
function CountView({ id, onBack }: { id: number; onBack: () => void }) {
  const { user, can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const data = usePolling(() => barApi.getCount<StockCountDetail>(id), 0, [id]);
  const [items, setItems] = useState<StockCountItem[] | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [scanning, setScanning] = useState(false);
  const [focusId, setFocusId] = useState<number | null>(null);
  const c = data.data;
  const rows = items ?? c?.items ?? [];
  const open = c?.status === 'open';
  const editable = open && user?.role !== 'owner' && (can('bar.sell') || can('bar.manage'));
  const approver = open && user?.role !== 'owner' && can('bar.manage');

  const counted = rows.filter((r) => r.countedQty !== null);
  const diffs = rows.filter((r) => (itemDiff(r) ?? 0) !== 0);
  const shortage = diffs.reduce((s, r) => s + Math.max(0, -diffCost(r, itemDiff(r)!)), 0);
  const surplus = diffs.reduce((s, r) => s + Math.max(0, diffCost(r, itemDiff(r)!)), 0);

  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (filter === 'all' || (filter === 'todo' ? r.countedQty === null : (itemDiff(r) ?? 0) !== 0)) &&
      (!needle || r.name.toLowerCase().includes(needle) || r.barcode === q.trim() || r.category.toLowerCase().includes(needle)),
  );

  const save = async (it: StockCountItem, qty: number | null) => {
    try {
      const r = await barApi.setCountItem<{ countedQty: number | null; expectedQty: number | null }>(id, it.productId, { countedQty: qty });
      setItems(rows.map((x) => (x.productId === it.productId ? { ...x, countedQty: r.countedQty, expectedQty: r.expectedQty, countedBy: qty === null ? null : user?.fullName || user?.username || null } : x)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Не удалось сохранить');
    }
  };

  async function finish() {
    const ok = await confirm({
      title: `Провести ревизию №${id}?`,
      message: `Посчитано ${counted.length} из ${rows.length}. Расхождений ${diffs.length}: недостача ${formatUZS(shortage)}, излишек ${formatUZS(surplus)}. Остатки посчитанных товаров станут фактическими, непосчитанные не изменятся.`,
      confirmText: 'Провести',
    });
    if (!ok.ok) return;
    const r = await run(() => barApi.finishCount<StockCountDetail>(id), { success: 'Ревизия проведена' });
    if (r) {
      setItems(null);
      data.refresh();
    }
  }
  async function cancel() {
    const ok = await confirm({ title: `Отменить ревизию №${id}?`, message: 'Остатки не изменятся, подсчёт сохранится в истории.', confirmText: 'Отменить ревизию', danger: true });
    if (!ok.ok) return;
    const r = await run(() => barApi.cancelCount(id), { success: 'Ревизия отменена' });
    if (r) {
      setItems(null);
      data.refresh();
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="ghost" size="sm" icon="chevronLeft" onClick={onBack}>
          Все ревизии
        </Button>
        {c && (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <b className="font-heading text-[16px]">
              Ревизия №{c.id} · {placeName(c.location)}
              {c.category ? ` · ${c.category}` : ''}
            </b>
            <StatusBadge c={c} />
          </div>
        )}
      </div>
      {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
      {data.loading && !c ? (
        <Skeleton lines={8} />
      ) : c ? (
        <>
          <div className="grid grid-cols-2 gap-2.5 min-[900px]:grid-cols-4">
            <KpiCard icon="box" label="Посчитано" value={`${counted.length} из ${rows.length}`} footnote={rows.length - counted.length ? `${open ? 'осталось' : 'не считали'} ${rows.length - counted.length}` : 'всё посчитано'} />
            <KpiCard icon="alert" label="Расхождения" value={diffs.length} footnote={`${plural(diffs.length, 'товар', 'товара', 'товаров')}`} />
            <KpiCard icon="minus" tone={shortage ? 'out' : undefined} label="Недостача" value={formatUZS(shortage)} footnote="по цене закупки" />
            <KpiCard icon="plus" tone={surplus ? 'debt' : undefined} label="Излишек" value={formatUZS(surplus)} footnote="по цене закупки" />
          </div>
          <div className="text-[13px] text-muted-foreground">
            Начата {formatDateTime(c.createdAt)}
            {c.createdBy ? ` · ${c.createdBy}` : ''}
            {c.closedAt ? ` · ${c.status === 'done' ? 'проведена' : 'отменена'} ${formatDateTime(c.closedAt)}${c.closedBy ? ` · ${c.closedBy}` : ''}` : ''}
            {c.note ? ` · ${c.note}` : ''}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SearchBox className="min-w-[220px] flex-1" placeholder="Название, категория или штрихкод" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск товара в ревизии" />
            {editable && (
              <Button tone="secondary" icon="scan" onClick={() => setScanning(true)}>
                Сканер
              </Button>
            )}
          </div>
          <Chips
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Все · ${rows.length}` },
              ...(open ? [{ value: 'todo' as const, label: `Не посчитано · ${rows.length - counted.length}` }] : []),
              { value: 'diff', label: `Расхождения · ${diffs.length}`, tone: diffs.length ? ('warning' as const) : undefined },
            ]}
          />

          {shown.length === 0 ? (
            <EmptyState icon="search" title={filter === 'todo' ? 'Всё посчитано' : 'Ничего не нашлось'} />
          ) : (
            <Card className="gap-0 overflow-hidden p-0">
              {shown.map((it) => (
                <CountRow key={it.productId} it={it} editable={editable} focus={focusId === it.productId} onSave={(qty) => save(it, qty)} />
              ))}
            </Card>
          )}

          {open && (
            <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
              {approver ? (
                <>
                  <Button tone="ghost" onClick={cancel} disabled={pending}>
                    Отменить ревизию
                  </Button>
                  <Button tone="primary" className="ml-auto" onClick={finish} loading={pending} disabled={!counted.length}>
                    Провести ревизию
                  </Button>
                </>
              ) : (
                <span className="text-[14px] text-muted-foreground">Посчитанное сохраняется сразу. Провести ревизию может администратор.</span>
              )}
            </div>
          )}
        </>
      ) : null}
      {scanning && (
        <BarcodeScanner
          title="Сканер: найти товар"
          onScan={(code) => {
            const it = rows.find((r) => r.barcode && r.barcode === code);
            setScanning(false);
            if (!it) {
              toast.error(`Товара со штрихкодом ${code} нет в этой ревизии`);
              return;
            }
            setFilter('all');
            setQ(it.name);
            setFocusId(it.productId);
          }}
          onClose={() => setScanning(false)}
        />
      )}
    </div>
  );
}

/** Ревизия склада: список ревизий или одна ревизия (?id=) */
export default function StockCountPage() {
  const [params, setParams] = useSearchParams();
  const id = Number(params.get('id')) || null;
  return id ? <CountView id={id} onBack={() => setParams({})} /> : <CountList onOpen={(n) => setParams({ id: String(n) })} />;
}
