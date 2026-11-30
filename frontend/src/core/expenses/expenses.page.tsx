import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { useMediaQuery, usePolling } from '../../shared/hooks';
import { addDays, EXPENSE_LABELS, formatDateTime, formatUZS, isoDate, todayISO } from '../../shared/format';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, IconButton, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, barFill, barList, barRow, barTrack, periodPanel } from '../../shared/ui';
import type { Expense } from './expenses.types';
import type { ExpenseCategory } from '../../shared/types';
import ExpenseSheet from './components/ExpenseSheet';
import DataTable from '../../shared/DataTable';
import { period } from '../../shared/validate';
import DatePicker from '../../shared/DatePicker';
import { cn } from '@/lib/utils';
import { Card, CardTitle } from '@/components/ui/card';
import * as expensesApi from './expenses.api';

interface Resp {
  rows: Expense[];
  total: number;
  cash: number;
  card: number;
  byCategory: Array<{ category: ExpenseCategory; total: number }>;
}

type Preset = 'today' | '7d' | 'month' | 'custom';

/** Расходы: владелец смотрит период, а не смену */
export default function ExpensesPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const { refresh: refreshSummary } = useSummary();
  const [preset, setPreset] = useState<Preset>('month');
  const [range, setRange] = useState({ from: isoDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: todayISO() });
  const [cat, setCat] = useState<string>('');
  const [adding, setAdding] = useState(false);

  const pick = (p: Preset) => {
    setPreset(p);
    const t = todayISO();
    if (p === 'today') setRange({ from: t, to: t });
    if (p === '7d') setRange({ from: addDays(t, -6), to: t });
    if (p === 'month') setRange({ from: isoDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: t });
  };

  const data = usePolling(() => expensesApi.listExpenses<Resp>(range.from, range.to, cat ? `&category=${cat}` : ''), 0, [range.from, range.to, cat]);
  const reload = async () => {
    await Promise.all([data.refresh(), refreshSummary()]);
  };
  usePageRefresh(reload);
  const d = data.data;
  const max = Math.max(...(d?.byCategory.map((c) => c.total) ?? [1]), 1);

  const desktop = useMediaQuery('(min-width: 1024px)');
  const del = async (e: Expense) => {
    const c = await confirm({ title: 'Удалить расход?', message: `${formatUZS(e.amount)} — ${e.comment || EXPENSE_LABELS[e.category]}`, confirmText: 'Удалить', danger: true });
    if (!c.ok) return;
    const r = await run(() => expensesApi.removeExpense(e.id), { success: 'Расход удалён' });
    if (r) reload();
  };
  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={reload}>
        {can('expenses.manage') && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setAdding(true)}>
            Расход
          </Button>
        )}
      </Toolbar>
      <Chips scroll options={[{ value: 'today', label: 'Сегодня' }, { value: '7d', label: '7 дней' }, { value: 'month', label: 'Этот месяц' }, { value: 'custom', label: 'Период' }]} value={preset} onChange={pick} />
      {preset === 'custom' && (
        <div className={periodPanel}>
          <Field label="С"><DatePicker value={range.from} max={range.to} ariaLabel="Период с" onChange={(v) => setRange({ from: v, to: v > range.to ? v : range.to })} /></Field>
          <Field label="По" error={period(range.from, range.to) || undefined}><DatePicker value={range.to} min={range.from} ariaLabel="Период по" onChange={(v) => setRange({ from: v < range.from ? v : range.from, to: v })} /></Field>
        </div>
      )}

      {data.error && <div className="mt-3"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      {data.loading && !d ? (
        <div className="mt-3"><Skeleton card lines={4} /></div>
      ) : d ? (
        <>
          {/* Итог одной строкой: всего, из них наличными и картой */}
          <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-muted-foreground">Итого за период</span>
            <b className="font-mono text-[24px] leading-[1.15] font-extrabold text-money-out tabular-nums print:text-black">{formatUZS(d.total)}</b>
            <span className="text-muted-foreground">
              наличными <b className="text-foreground tabular-nums">{formatUZS(d.cash)}</b> · картой <b className="text-money-card tabular-nums print:text-black">{formatUZS(d.card)}</b>
            </span>
          </div>
          <div className="mt-3 flex flex-col gap-[14px] [&>[data-slot=card]]:m-0 lg:grid lg:grid-cols-[290px_minmax(0,1fr)] lg:items-start lg:gap-4">
          {d.byCategory.length > 0 && (
            <Card className="lg:sticky lg:top-[calc(var(--header-h,64px)+12px)] [&_.bar-row]:grid-cols-[1fr_auto] [&_.bar-row]:gap-x-2.5 [&_.bar-row]:gap-y-1 [&_.bar-track]:col-span-full [&_.bar-track]:row-start-2">
              <CardTitle>По категориям</CardTitle>
              <div className={barList}>
                {d.byCategory.map((c) => (
                  <button type="button" key={c.category} className={cn(barRow, '-my-1 rounded-md py-1')} onClick={() => setCat(cat === c.category ? '' : c.category)} style={{ textAlign: 'left' }}>
                    <span>{EXPENSE_LABELS[c.category] ?? c.category}{cat === c.category ? ' ✓' : ''}</span>
                    <span className={barTrack}><span className={barFill} style={{ display: 'block', width: `${(c.total / max) * 100}%`, background: 'var(--out)' }} /></span>
                    <b className="tabular-nums">{formatUZS(c.total)}</b>
                  </button>
                ))}
              </div>
            </Card>
          )}
          <div className={cn(cardList, 'lg:only:col-span-full')}>
            {d.rows.length === 0 ? (
              <EmptyState icon="wallet" title="Расходов за период нет" text={can('expenses.manage') ? 'Запишите закупку, зарплату или аренду кнопкой «+ Расход».' : undefined} />
            ) : desktop ? (
              <DataTable
                rows={d.rows}
                rowKey={(e) => e.id}
                caption="Расходы за период"
                columns={[
                  { key: 'd', title: 'Когда', width: '112px', render: (e) => <span className="whitespace-nowrap text-muted-foreground tabular-nums">{formatDateTime(e.createdAt).replace(', ', ' ')}</span> },
                  { key: 'w', title: 'Что', render: (e) => <b>{e.comment || EXPENSE_LABELS[e.category]}</b> },
                  { key: 'c', title: 'Категория', width: '112px', render: (e) => <Badge>{EXPENSE_LABELS[e.category]}</Badge> },
                  { key: 'm', title: 'Оплата', width: '76px', render: (e) => <Badge tone={e.paymentMethod === 'card' ? 'info' : 'neutral'}>{e.paymentMethod === 'cash' ? 'нал' : 'карта'}</Badge> },
                  { key: 'u', title: 'Кто', width: '140px', render: (e) => <span className="block truncate text-muted-foreground" title={e.shiftId ? `смена #${e.shiftId}` : undefined}>{e.createdBy ?? '—'}{e.shiftId ? <small className="text-faint"> #{e.shiftId}</small> : ''}</span> },
                  { key: 'a', title: 'Сумма', align: 'right', width: '124px', render: (e) => <b className="whitespace-nowrap tabular-nums text-money-out print:text-black">−{formatUZS(e.amount)}</b> },
                  ...(can('expenses.manage')
                    ? [{ key: 'x', title: '', width: '52px', align: 'right' as const, render: (e: Expense) => <IconButton icon="trash" label="Удалить расход" onClick={() => del(e)} /> }]
                    : []),
                ]}
              />
            ) : (
              d.rows.map((e) => (
                <div {...cardItem()} key={e.id}>
                  <div className={itemMain}>
                    <div className={itemTitle}>{e.comment || EXPENSE_LABELS[e.category]}</div>
                    <div className={itemSub}>{formatDateTime(e.createdAt)} · {e.createdBy ?? '—'}{e.shiftId ? ` · смена #${e.shiftId}` : ''}</div>
                  </div>
                  <div className={itemSide}>
                    <b className="tabular-nums text-money-out print:text-black">−{formatUZS(e.amount)}</b>
                    <div className="flex items-center gap-2" style={{ gap: 4 }}>
                      <Badge>{EXPENSE_LABELS[e.category]}</Badge>
                      <Badge tone={e.paymentMethod === 'card' ? 'info' : 'neutral'}>{e.paymentMethod === 'cash' ? 'нал' : 'карта'}</Badge>
                    </div>
                  </div>
                  {can('expenses.manage') && (
                    <IconButton icon="trash" label="Удалить расход" onClick={() => del(e)} />
                  )}
                </div>
              ))
            )}
          </div>
          </div>
        </>
      ) : null}
      {adding && <ExpenseSheet onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
    </div>
  );
}
