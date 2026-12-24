import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { addDays, EXPENSE_LABELS, formatDateTime, formatUZS, isoDate, todayISO } from '@/shared/format';
import { period } from '@/shared/validate';
import { useAuth } from '@/solid/shared/auth';
import DataTable, { type Column } from '@/solid/shared/DataTable.solid';
import DatePicker from '@/solid/shared/DatePicker.solid';
import { createLiveQuery, createMediaQuery } from '@/solid/shared/hooks';
import { usePageRefresh, useSummaryRefresh } from '@/solid/shared/summary';
import { Card, CardTitle } from '@/solid/components/ui/parts.solid';
import {
  Busy,
  Badge,
  Button,
  Chips,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Skeleton,
  Toolbar,
  barFill,
  barList,
  barRow,
  barTrack,
  cardItem,
  cardList,
  itemMain,
  itemSide,
  itemSub,
  itemTitle,
  periodPanel,
  useAction,
  useConfirm,
} from '@/solid/shared/ui';
import { rpc } from '@/shared/rpc';
import ExpenseSheet from './components/ExpenseSheet.solid';
import type { Expense } from './expenses.types';

type Preset = 'today' | '7d' | 'month' | 'custom';

const monthStart = () => isoDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: 'today', label: 'Сегодня' },
  { value: '7d', label: '7 дней' },
  { value: 'month', label: 'Этот месяц' },
  { value: 'custom', label: 'Период' },
];

/**
 * Расходы: владелец смотрит период, а не смену. Данные — серверными функциями (`rpc.expenses.*`, expenses.server.ts):
 * тип ответа приходит с сервера, а не задаётся экраном. Живые данные: расход, записанный на кассе (смена, зарплата,
 * приз турнира, оплата поставщику, приход товара), появляется здесь сам — сервер сообщает тему expenses.
 */
export default function ExpensesPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const refreshSummary = useSummaryRefresh();
  const [preset, setPreset] = createSignal<Preset>('month');
  const [range, setRange] = createSignal({ from: monthStart(), to: todayISO() });
  const [cat, setCat] = createSignal('');
  const [adding, setAdding] = createSignal(false);

  const pick = (p: Preset) => {
    setPreset(p);
    const t = todayISO();
    if (p === 'today') setRange({ from: t, to: t });
    if (p === '7d') setRange({ from: addDays(t, -6), to: t });
    if (p === 'month') setRange({ from: monthStart(), to: t });
  };

  const data = createLiveQuery({
    source: () => [range().from, range().to, cat()] as const,
    fetch: ([from, to, c]) => rpc.expenses.list({ from, to, category: c || undefined }),
    topics: ['expenses'],
  });
  const reload = async () => {
    await Promise.all([data.refresh(), refreshSummary()]);
  };
  usePageRefresh(reload);
  const d = () => data.data();
  const max = createMemo(() => Math.max(...(d()?.byCategory.map((c) => c.total) ?? [1]), 1));
  const desktop = createMediaQuery('(min-width: 1024px)');
  const manage = () => can('expenses.manage');

  const del = async (e: Expense) => {
    const c = await confirm({ title: 'Удалить расход?', message: `${formatUZS(e.amount)} — ${e.comment || EXPENSE_LABELS[e.category]}`, confirmText: 'Удалить', danger: true });
    if (!c.ok) return;
    const r = await run(() => rpc.expenses.remove({ id: e.id }), { success: 'Расход удалён' });
    if (r) void reload();
  };

  const method = (e: Expense) => (
    <Badge tone={e.paymentMethod === 'card' ? 'info' : 'neutral'}>{e.paymentMethod === 'cash' ? 'нал' : 'карта'}</Badge>
  );
  const columns = (): Column<Expense>[] => [
    {
      key: 'd',
      title: 'Когда',
      width: '112px',
      render: (e) => <span class="whitespace-nowrap text-muted-foreground tabular-nums">{formatDateTime(e.createdAt).replace(', ', ' ')}</span>,
    },
    { key: 'w', title: 'Что', render: (e) => <b>{e.comment || EXPENSE_LABELS[e.category]}</b> },
    { key: 'c', title: 'Категория', width: '112px', render: (e) => <Badge>{EXPENSE_LABELS[e.category]}</Badge> },
    { key: 'm', title: 'Оплата', width: '76px', render: method },
    {
      key: 'u',
      title: 'Кто',
      width: '140px',
      render: (e) => (
        <span class="block truncate text-muted-foreground" title={e.shiftId ? `смена #${e.shiftId}` : undefined}>
          {e.createdBy ?? '—'}
          {e.shiftId ? <small class="text-faint"> #{e.shiftId}</small> : ''}
        </span>
      ),
    },
    { key: 'a', title: 'Сумма', align: 'right', width: '124px', render: (e) => <b class="whitespace-nowrap tabular-nums text-money-out print:text-black">−{formatUZS(e.amount)}</b> },
    ...(manage() ? [{ key: 'x', title: '', width: '52px', align: 'right' as const, render: (e: Expense) => <IconButton icon="trash" label="Удалить расход" onClick={() => del(e)} /> }] : []),
  ];

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={reload}>
        <Show when={manage()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setAdding(true)}>
            Расход
          </Button>
        </Show>
      </Toolbar>
      <Chips scroll options={PRESETS} value={preset()} onChange={pick} />
      <Show when={preset() === 'custom'}>
        <div class={periodPanel}>
          <Field label="С">
            <DatePicker value={range().from} max={range().to} ariaLabel="Период с" onChange={(v) => setRange({ from: v, to: v > range().to ? v : range().to })} />
          </Field>
          <Field label="По" error={period(range().from, range().to) || undefined}>
            <DatePicker value={range().to} min={range().from} ariaLabel="Период по" onChange={(v) => setRange({ from: v < range().from ? v : range().from, to: v })} />
          </Field>
        </div>
      </Show>

      <Show when={data.error()}>
        <div class="mt-3">
          <ErrorState message={data.error()} onRetry={data.refresh} />
        </div>
      </Show>
      <Busy on={data.changing()}>
        <Show
          when={d()}
          fallback={
            <Show when={data.loading()}>
              <div class="mt-3">
                <Skeleton card lines={4} />
              </div>
            </Show>
          }
        >
          {(r) => (
            <>
              {/* Итог одной строкой: всего, из них наличными и картой */}
              <div class="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span class="text-muted-foreground">Итого за период</span>
                <b class="font-mono text-[24px] leading-[1.15] font-extrabold text-money-out tabular-nums print:text-black">{formatUZS(r().total)}</b>
                <span class="text-muted-foreground">
                  наличными <b class="text-foreground tabular-nums">{formatUZS(r().cash)}</b> · картой <b class="text-money-card tabular-nums print:text-black">{formatUZS(r().card)}</b>
                </span>
              </div>
              <div class="mt-3 flex flex-col gap-[14px] [&>[data-slot=card]]:m-0 lg:grid lg:grid-cols-[290px_minmax(0,1fr)] lg:items-start lg:gap-4">
                <Show when={r().byCategory.length > 0}>
                  <Card class="lg:sticky lg:top-[calc(var(--header-h,64px)+12px)] [&_.bar-row]:grid-cols-[1fr_auto] [&_.bar-row]:gap-x-2.5 [&_.bar-row]:gap-y-1 [&_.bar-track]:col-span-full [&_.bar-track]:row-start-2">
                    <CardTitle>По категориям</CardTitle>
                    <div class={barList}>
                      <For each={r().byCategory}>
                        {(c) => (
                          <button type="button" class={cn(barRow, '-my-1 rounded-md py-1')} onClick={() => setCat(cat() === c.category ? '' : c.category)} style={{ 'text-align': 'left' }}>
                            <span>
                              {EXPENSE_LABELS[c.category] ?? c.category}
                              {cat() === c.category ? ' ✓' : ''}
                            </span>
                            <span class={barTrack}>
                              <span class={barFill} style={{ display: 'block', width: `${(c.total / max()) * 100}%`, background: 'var(--out)' }} />
                            </span>
                            <b class="tabular-nums">{formatUZS(c.total)}</b>
                          </button>
                        )}
                      </For>
                    </div>
                  </Card>
                </Show>
                <div class={cn(cardList, 'lg:only:col-span-full')}>
                  <Show
                    when={r().rows.length > 0}
                    fallback={<EmptyState icon="wallet" title="Расходов за период нет" text={manage() ? 'Запишите закупку, зарплату или аренду кнопкой «+ Расход».' : undefined} />}
                  >
                    <Show
                      when={desktop()}
                      fallback={
                        <For each={r().rows}>
                          {(e) => (
                            <div {...cardItem()}>
                              <div class={itemMain}>
                                <div class={itemTitle}>{e.comment || EXPENSE_LABELS[e.category]}</div>
                                <div class={itemSub}>
                                  {formatDateTime(e.createdAt)} · {e.createdBy ?? '—'}
                                  {e.shiftId ? ` · смена #${e.shiftId}` : ''}
                                </div>
                              </div>
                              <div class={itemSide}>
                                <b class="tabular-nums text-money-out print:text-black">−{formatUZS(e.amount)}</b>
                                <div class="flex items-center gap-2" style={{ gap: '4px' }}>
                                  <Badge>{EXPENSE_LABELS[e.category]}</Badge>
                                  {method(e)}
                                </div>
                              </div>
                              <Show when={manage()}>
                                <IconButton icon="trash" label="Удалить расход" onClick={() => del(e)} />
                              </Show>
                            </div>
                          )}
                        </For>
                      }
                    >
                      <DataTable rows={r().rows} rowKey={(e) => e.id} caption="Расходы за период" columns={columns()} />
                    </Show>
                  </Show>
                </div>
              </div>
            </>
          )}
        </Show>
      </Busy>
      <Show when={adding()}>
        <ExpenseSheet
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void reload();
          }}
        />
      </Show>
    </div>
  );
}
