import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatUZS, plural, ROLE_LABELS, todayISO } from '../../shared/format';
import { useMediaQuery, usePolling } from '../../shared/hooks';
import { Badge, Button, EmptyState, ErrorState, IconButton, Menu, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSub, itemTitle, useAction, useConfirm } from '../../shared/ui';
import DataTable from '../../shared/DataTable';
import { KpiCard } from '../reports';
import { cn } from '@/lib/utils';
import type { EntryKind, PayrollEntry, PayrollRow, PayrollView } from './payroll.types';
import { ENTRY_LABEL, EntryList, PayBreakdown, monthTitle, shiftMonth } from './components/PayBreakdown';
import { EntrySheet, RatesSheet } from './components/PaySheets';
import * as payrollApi from './payroll.api';

const roleText = (r: string) => ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r;

function DueCell({ r }: { r: PayrollRow }) {
  // Ничего не начислено и не выдано — не «выплачено», а просто пусто
  if (r.accrued === 0 && r.advance + r.payout === 0) return <span className="text-faint" title="Нет начислений">—</span>;
  if (r.due === 0) return <span className="text-money-in">выплачено</span>;
  return <b className={cn('whitespace-nowrap tabular-nums', r.due > 0 ? 'text-money-debt' : 'text-money-out')}>{r.due < 0 ? `переплата ${formatUZS(-r.due)}` : formatUZS(r.due)}</b>;
}

/**
 * Зарплата за месяц: оклад, смены, процент мастера, премии и штрафы — минус авансы и выплаты.
 * Аванс и выплата — расход «Зарплата» (наличные — из кассы открытой смены).
 */
export default function PayrollPage() {
  const [params, setParams] = useSearchParams();
  const current = todayISO().slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : current;
  const desktop = useMediaQuery('(min-width: 900px)');
  const confirm = useConfirm();
  const { run } = useAction();
  const data = usePolling(() => payrollApi.loadPayroll<PayrollView>(month), 0, [month]);
  const [rates, setRates] = useState<PayrollRow | null>(null);
  const [entry, setEntry] = useState<{ r: PayrollRow; kind: EntryKind } | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const allRows = data.data?.rows ?? [];
  // У кого оплата не задана и за месяц ничего нет — не строка прочерков, а одна строка внизу
  const idle = (x: PayrollRow) => !x.monthly && !x.perShift && !x.accrued && !x.advance && !x.payout && !x.commission && x.entries.length === 0;
  const idleCount = allRows.filter(idle).length;
  const [showIdle, setShowIdle] = useState(false);
  const rows = showIdle ? allRows : allRows.filter((x) => !idle(x));
  const totals = data.data?.totals;
  const go = (m: string) => setParams(m === current ? {} : { month: m }, { replace: true });

  const voidEntry = async (e: PayrollEntry) => {
    const ok = await confirm({
      title: `Отменить: ${ENTRY_LABEL[e.kind].toLowerCase()} ${formatUZS(e.amount)}?`,
      message: e.method === 'cash' ? 'Деньги вернутся в кассу смены — расход «Зарплата» удалится.' : 'Запись останется в истории зачёркнутой.',
      confirmText: 'Отменить запись',
      danger: true,
    });
    if (!ok.ok) return;
    const r = await run(() => payrollApi.voidEntry(e.id), { success: 'Запись отменена' });
    if (r) data.refresh();
  };

  const actions = (r: PayrollRow) => (
    <Menu
      label={r.name}
      items={[
        { label: 'Выплатить остаток', icon: 'cash', disabled: r.due <= 0, onClick: () => setEntry({ r, kind: 'payout' }) },
        { label: 'Аванс', icon: 'wallet', onClick: () => setEntry({ r, kind: 'advance' }) },
        { label: 'Премия', icon: 'gift', onClick: () => setEntry({ r, kind: 'bonus' }) },
        { label: 'Штраф', icon: 'minus', onClick: () => setEntry({ r, kind: 'penalty' }) },
        { label: 'Ставки: оклад и за смену', icon: 'edit', onClick: () => setRates(r) },
      ]}
    />
  );

  return (
    <div className="flex w-full flex-col gap-3">
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        <div className="flex items-center gap-1">
          <IconButton icon="chevronLeft" label="Прошлый месяц" onClick={() => go(shiftMonth(month, -1))} />
          <b className="min-w-[130px] text-center tabular-nums">{monthTitle(month)}</b>
          <IconButton icon="chevronRight" label="Следующий месяц" onClick={() => go(shiftMonth(month, 1))} disabled={month >= current} />
        </div>
      </Toolbar>
      <div className="grid grid-cols-1 gap-2.5 min-[600px]:grid-cols-3">
        <KpiCard icon="chart" label="Начислено" value={totals ? formatUZS(totals.accrued) : '…'} footnote="оклады, смены, проценты, премии − штрафы" />
        <KpiCard icon="cash" label="Выдано" value={totals ? formatUZS(totals.paid) : '…'} footnote="авансы и выплаты" />
        <KpiCard icon="wallet" tone={totals?.due ? 'debt' : undefined} label="К выплате" value={totals ? formatUZS(totals.due) : '…'} footnote={monthTitle(month).toLowerCase()} />
      </div>
      {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
      {data.loading && !data.data ? (
        <Skeleton lines={6} />
      ) : allRows.length === 0 ? (
        <EmptyState icon="users" title="Сотрудников нет" text="Добавьте сотрудников в разделе «Сотрудники» — здесь появится их зарплата." />
      ) : rows.length === 0 ? (
        <EmptyState icon="wallet" title="Оплата пока никому не задана" text="Задайте оклад, ставку за смену или процент — тогда здесь появится начисление." />
      ) : desktop ? (
        <DataTable
          rows={rows}
          rowKey={(r) => r.userId}
          caption={`Зарплата: ${monthTitle(month)}`}
          rowClass={(r) => (!r.isActive ? '[&>td]:opacity-60' : '')}
          expand={(r) => (
            <div className="grid gap-4 min-[1100px]:grid-cols-[minmax(0,420px)_1fr]">
              <PayBreakdown r={r} />
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button tone="primary" size="sm" icon="cash" disabled={r.due <= 0} onClick={() => setEntry({ r, kind: 'payout' })}>
                    Выплатить остаток
                  </Button>
                  <Button tone="secondary" size="sm" onClick={() => setEntry({ r, kind: 'advance' })}>Аванс</Button>
                  <Button tone="secondary" size="sm" onClick={() => setEntry({ r, kind: 'bonus' })}>Премия</Button>
                  <Button tone="secondary" size="sm" onClick={() => setEntry({ r, kind: 'penalty' })}>Штраф</Button>
                  <Button tone="ghost" size="sm" icon="edit" onClick={() => setRates(r)}>Ставки</Button>
                </div>
                <EntryList entries={r.entries} onVoid={voidEntry} />
              </div>
            </div>
          )}
          columns={[
            {
              key: 'who',
              title: 'Сотрудник',
              render: (r) => (
                <span className="min-w-0">
                  <b className="block truncate">{r.name}</b>
                  <small className="block text-[12px] text-muted-foreground">
                    {roleText(r.role)}
                    {!r.isActive ? ' · отключён' : ''}
                  </small>
                </span>
              ),
            },
            { key: 'monthly', title: 'Оклад', width: '120px', align: 'right', render: (r) => <span className="whitespace-nowrap tabular-nums">{r.monthly ? formatUZS(r.isActive ? r.monthly : 0) : '—'}</span> },
            {
              key: 'shifts',
              title: 'Смены',
              width: '140px',
              align: 'right',
              render: (r) => (r.shifts || r.perShift ? <span className="whitespace-nowrap tabular-nums">{formatUZS(r.shiftsPay)}<small className="block text-[12px] text-muted-foreground">{r.shifts} × {formatUZS(r.perShift)}</small></span> : '—'),
            },
            { key: 'pct', title: 'Процент, занятия', width: '130px', align: 'right', render: (r) => (r.commission ? <span className="whitespace-nowrap tabular-nums">{formatUZS(r.commission)}{r.lessons ? <small className="block text-muted-foreground">занятий: {r.lessons}</small> : null}</span> : '—') },
            {
              key: 'adj',
              title: 'Премии / штрафы',
              width: '140px',
              align: 'right',
              render: (r) =>
                r.bonus || r.penalty ? (
                  <span className="whitespace-nowrap tabular-nums">
                    {r.bonus > 0 && <span className="block text-money-in">+{formatUZS(r.bonus)}</span>}
                    {r.penalty > 0 && <span className="block text-money-out">−{formatUZS(r.penalty)}</span>}
                  </span>
                ) : (
                  '—'
                ),
            },
            { key: 'acc', title: 'Начислено', width: '130px', align: 'right', render: (r) => (r.accrued || r.advance + r.payout ? <b className="whitespace-nowrap tabular-nums">{formatUZS(r.accrued)}</b> : <span className="text-faint">—</span>) },
            { key: 'paid', title: 'Выдано', width: '120px', align: 'right', render: (r) => <span className="whitespace-nowrap tabular-nums">{r.advance + r.payout ? formatUZS(r.advance + r.payout) : '—'}</span> },
            { key: 'due', title: 'К выплате', width: '140px', align: 'right', render: (r) => <DueCell r={r} /> },
            { key: 'menu', title: '', width: '52px', align: 'right', render: actions },
          ]}
        />
      ) : (
        <div className={cardList}>
          {rows.map((r) => (
            <div key={r.userId} {...cardItem()} style={{ opacity: r.isActive ? 1 : 0.7, flexWrap: 'wrap' }}>
              <button type="button" className={cn(itemMain, 'text-left')} onClick={() => setOpenId(openId === r.userId ? null : r.userId)} aria-expanded={openId === r.userId}>
                <div className={itemTitle}>{r.name}</div>
                <div className={itemSub}>
                  {roleText(r.role)} · начислено {formatUZS(r.accrued)}
                </div>
                <div className={itemSub}>
                  к выплате: <DueCell r={r} />
                </div>
              </button>
              {actions(r)}
              {openId === r.userId && (
                <div className="flex w-full flex-col gap-2 pt-2">
                  <PayBreakdown r={r} />
                  <EntryList entries={r.entries} onVoid={voidEntry} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {idleCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[14px] text-muted-foreground">
          {showIdle ? 'Показаны все сотрудники' : `Оплата не задана: ${idleCount} ${plural(idleCount, 'сотрудник', 'сотрудника', 'сотрудников')}`}
          <Button tone="ghost" size="sm" onClick={() => setShowIdle(!showIdle)}>
            {showIdle ? 'Скрыть без оплаты' : 'Показать и настроить'}
          </Button>
        </div>
      )}
      {rows.some((r) => r.due < 0) && <Badge tone="warning">Есть переплата — она уменьшит выплату, когда начислится следующая часть</Badge>}
      {rates && (
        <RatesSheet
          r={rates}
          onClose={() => setRates(null)}
          onDone={() => {
            setRates(null);
            data.refresh();
          }}
        />
      )}
      {entry && (
        <EntrySheet
          r={entry.r}
          month={month}
          kind={entry.kind}
          onClose={() => setEntry(null)}
          onDone={() => {
            setEntry(null);
            data.refresh();
          }}
        />
      )}
    </div>
  );
}
