import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS, plural, ROLE_LABELS, todayISO } from '@/shared/format';
import DataTable, { type Column } from '@/solid/shared/DataTable.solid';
import { createLiveQuery, createMediaQuery } from '@/solid/shared/hooks';
import { useLocation, useNavigate } from '@/solid/shared/router';
import { usePageRefresh } from '@/solid/shared/summary';
import { Busy, Badge, Button, EmptyState, ErrorState, Menu, PeriodNav, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSub, itemTitle, useAction, useConfirm } from '@/solid/shared/ui';
import { KpiCard } from '@/core/reports/components/KpiCard.solid';
import { rpc } from '@/shared/rpc';
import type { EntryKind, PayrollEntry, PayrollRow, PayrollView } from './payroll.types';
import { ENTRY_LABEL, isIdle, monthTitle, shiftMonth } from './payroll.format';
import { EntryList, PayBreakdown } from './components/PayBreakdown.solid';
import { EntrySheet, RatesSheet } from './components/PaySheets.solid';

/** Строка с id = userId: хранилище сливает ответ по id — у сотрудника тот же объект после обновления */
type Row = PayrollRow & { id: number };
const roleText = (r: string) => ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r;
type View = Omit<PayrollView, 'rows'> & { rows: Row[] };

function DueCell(props: { r: PayrollRow }) {
  return (
    <Show
      // Ничего не начислено и не выдано — не «выплачено», а просто пусто
      when={!(props.r.accrued === 0 && props.r.advance + props.r.payout === 0)}
      fallback={
        <span class="text-faint" title="Нет начислений">
          —
        </span>
      }
    >
      <Show when={props.r.due !== 0} fallback={<span class="text-money-in">выплачено</span>}>
        <b class={cn('whitespace-nowrap tabular-nums', props.r.due > 0 ? 'text-money-debt' : 'text-money-out')}>{props.r.due < 0 ? `переплата ${formatUZS(-props.r.due)}` : formatUZS(props.r.due)}</b>
      </Show>
    </Show>
  );
}

/**
 * Зарплата за месяц: оклад, смены, процент мастера, премии и штрафы — минус авансы и выплаты.
 * Аванс и выплата — расход «Зарплата» (наличные — из кассы открытой смены).
 * Живые данные: запись с другого устройства, новая смена, оплаченный визит мастера, отмеченное занятие учителя,
 * изменения в карточке сотрудника — расчёт обновляется сам (темы payroll, users, shifts).
 */
export default function PayrollPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const current = todayISO().slice(0, 7);
  const month = createMemo(() => {
    const m = new URLSearchParams(location().search).get('month') ?? '';
    return /^\d{4}-\d{2}$/.test(m) ? m : current;
  });
  const go = (m: string) => navigate(location().pathname + (m === current ? '' : `?month=${m}`), { replace: true });
  const desktop = createMediaQuery('(min-width: 900px)');
  const confirm = useConfirm();
  const { run } = useAction();
  const data = createLiveQuery({
    source: month,
    fetch: (m) => rpc.payroll.list({ month: m }).then((v): View => ({ ...v, rows: v.rows.map((r) => ({ id: r.userId, ...r })) })),
    topics: ['payroll', 'users', 'shifts'],
  });
  usePageRefresh(data.refresh);
  const [rates, setRates] = createSignal<PayrollRow | null>(null);
  const [entry, setEntry] = createSignal<{ r: PayrollRow; kind: EntryKind } | null>(null);
  const [openId, setOpenId] = createSignal<number | null>(null);
  const [showIdle, setShowIdle] = createSignal(false);
  const allRows = () => data.data()?.rows ?? [];
  const idleCount = createMemo(() => allRows().filter(isIdle).length);
  const rows = createMemo(() => (showIdle() ? allRows() : allRows().filter((x) => !isIdle(x))));
  const totals = () => data.data()?.totals;

  const voidEntry = async (e: PayrollEntry) => {
    const ok = await confirm({
      title: `Отменить: ${ENTRY_LABEL[e.kind].toLowerCase()} ${formatUZS(e.amount)}?`,
      message: e.method === 'cash' ? 'Деньги вернутся в кассу смены — расход «Зарплата» удалится.' : 'Запись останется в истории зачёркнутой.',
      confirmText: 'Отменить запись',
      danger: true,
    });
    if (!ok.ok) return;
    const r = await run(() => rpc.payroll.voidEntry({ id: e.id }), { success: 'Запись отменена' });
    if (r) void data.refresh();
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

  const num = 'whitespace-nowrap tabular-nums';
  const columns: Column<Row>[] = [
    {
      key: 'who',
      title: 'Сотрудник',
      render: (r) => (
        <span class="min-w-0">
          <b class="block truncate">{r.name}</b>
          <small class="block text-[12px] text-muted-foreground">
            {roleText(r.role)}
            {!r.isActive ? ' · отключён' : ''}
          </small>
        </span>
      ),
    },
    { key: 'monthly', title: 'Оклад', width: '120px', align: 'right', render: (r) => <span class={num}>{r.monthly ? formatUZS(r.isActive ? r.monthly : 0) : '—'}</span> },
    {
      key: 'shifts',
      title: 'Смены',
      width: '140px',
      align: 'right',
      render: (r) => (
        <Show when={r.shifts || r.perShift} fallback="—">
          <span class={num}>
            {formatUZS(r.shiftsPay)}
            <small class="block text-[12px] text-muted-foreground">
              {r.shifts} × {formatUZS(r.perShift)}
            </small>
          </span>
        </Show>
      ),
    },
    {
      key: 'pct',
      title: 'Процент, занятия',
      width: '130px',
      align: 'right',
      render: (r) => (
        <Show when={r.commission} fallback="—">
          <span class={num}>
            {formatUZS(r.commission)}
            <Show when={r.lessons}>
              <small class="block text-muted-foreground">занятий: {r.lessons}</small>
            </Show>
          </span>
        </Show>
      ),
    },
    {
      key: 'adj',
      title: 'Премии / штрафы',
      width: '140px',
      align: 'right',
      render: (r) => (
        <Show when={r.bonus || r.penalty} fallback="—">
          <span class={num}>
            <Show when={r.bonus > 0}>
              <span class="block text-money-in">+{formatUZS(r.bonus)}</span>
            </Show>
            <Show when={r.penalty > 0}>
              <span class="block text-money-out">−{formatUZS(r.penalty)}</span>
            </Show>
          </span>
        </Show>
      ),
    },
    {
      key: 'acc',
      title: 'Начислено',
      width: '130px',
      align: 'right',
      render: (r) => (
        <Show when={r.accrued || r.advance + r.payout} fallback={<span class="text-faint">—</span>}>
          <b class={num}>{formatUZS(r.accrued)}</b>
        </Show>
      ),
    },
    { key: 'paid', title: 'Выдано', width: '120px', align: 'right', render: (r) => <span class={num}>{r.advance + r.payout ? formatUZS(r.advance + r.payout) : '—'}</span> },
    { key: 'due', title: 'К выплате', width: '140px', align: 'right', render: (r) => <DueCell r={r} /> },
    { key: 'menu', title: '', width: '52px', align: 'right', render: actions },
  ];

  return (
    <div class="flex w-full flex-col gap-3">
      <Toolbar updatedAt={data.updatedAt()} onRefresh={data.refresh}>
        <PeriodNav
          unit="month"
          label={monthTitle(month())}
          onPrev={() => go(shiftMonth(month(), -1))}
          onNext={() => go(shiftMonth(month(), 1))}
          nextDisabled={month() >= current}
          onReset={() => go(current)}
          isCurrent={month() === current}
        />
      </Toolbar>
      <Busy on={data.changing()} class="flex flex-col gap-3">
        <div class="grid grid-cols-1 gap-2.5 min-[600px]:grid-cols-3">
          <KpiCard icon="chart" label="Начислено" value={totals() ? formatUZS(totals()!.accrued) : '…'} footnote="оклады, смены, проценты, премии − штрафы" />
          <KpiCard icon="cash" label="Выдано" value={totals() ? formatUZS(totals()!.paid) : '…'} footnote="авансы и выплаты" />
          <KpiCard icon="wallet" tone={totals()?.due ? 'debt' : undefined} label="К выплате" value={totals() ? formatUZS(totals()!.due) : '…'} footnote={monthTitle(month()).toLowerCase()} />
        </div>
        <Show when={data.error()}>
          <ErrorState message={data.error()} onRetry={data.refresh} />
        </Show>
        <Show
          when={!(data.loading() && !data.data())}
          fallback={<Skeleton lines={6} />}
        >
          <Show
            when={allRows().length > 0}
            fallback={<EmptyState icon="users" title="Сотрудников нет" text="Добавьте сотрудников в разделе «Сотрудники» — здесь появится их зарплата." />}
          >
            <Show
              when={rows().length > 0}
              fallback={<EmptyState icon="wallet" title="Оплата пока никому не задана" text="Задайте оклад, ставку за смену или процент — тогда здесь появится начисление." />}
            >
              <Show
                when={desktop()}
                fallback={
                  <div class={cardList}>
                    <For each={rows()}>
                      {(r) => (
                        <div {...cardItem()} style={{ opacity: r.isActive ? 1 : 0.7, 'flex-wrap': 'wrap' }}>
                          <button type="button" class={cn(itemMain, 'text-left')} onClick={() => setOpenId(openId() === r.userId ? null : r.userId)} aria-expanded={openId() === r.userId}>
                            <div class={itemTitle}>{r.name}</div>
                            <div class={itemSub}>
                              {roleText(r.role)} · начислено {formatUZS(r.accrued)}
                            </div>
                            <div class={itemSub}>
                              к выплате: <DueCell r={r} />
                            </div>
                          </button>
                          {actions(r)}
                          <Show when={openId() === r.userId}>
                            <div class="flex w-full flex-col gap-2 pt-2">
                              <PayBreakdown r={r} />
                              <EntryList entries={r.entries} onVoid={voidEntry} />
                            </div>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                }
              >
                <DataTable
                  rows={rows()}
                  rowKey={(r) => r.userId}
                  caption={`Зарплата: ${monthTitle(month())}`}
                  rowClass={(r) => (!r.isActive ? '[&>td]:opacity-60' : '')}
                  expand={(r) => (
                    <div class="grid gap-4 min-[1100px]:grid-cols-[minmax(0,420px)_1fr]">
                      <PayBreakdown r={r} />
                      <div class="flex flex-col gap-2">
                        <div class="flex flex-wrap gap-2">
                          <Button tone="primary" size="sm" icon="cash" disabled={r.due <= 0} onClick={() => setEntry({ r, kind: 'payout' })}>
                            Выплатить остаток
                          </Button>
                          <Button tone="secondary" size="sm" onClick={() => setEntry({ r, kind: 'advance' })}>
                            Аванс
                          </Button>
                          <Button tone="secondary" size="sm" onClick={() => setEntry({ r, kind: 'bonus' })}>
                            Премия
                          </Button>
                          <Button tone="secondary" size="sm" onClick={() => setEntry({ r, kind: 'penalty' })}>
                            Штраф
                          </Button>
                          <Button tone="ghost" size="sm" icon="edit" onClick={() => setRates(r)}>
                            Ставки
                          </Button>
                        </div>
                        <EntryList entries={r.entries} onVoid={voidEntry} />
                      </div>
                    </div>
                  )}
                  columns={columns}
                />
              </Show>
            </Show>
          </Show>
        </Show>
      </Busy>
      <Show when={idleCount() > 0}>
        <div class="flex flex-wrap items-center gap-2 text-[14px] text-muted-foreground">
          {showIdle() ? 'Показаны все сотрудники' : `Оплата не задана: ${idleCount()} ${plural(idleCount(), 'сотрудник', 'сотрудника', 'сотрудников')}`}
          <Button tone="ghost" size="sm" onClick={() => setShowIdle(!showIdle())}>
            {showIdle() ? 'Скрыть без оплаты' : 'Показать и настроить'}
          </Button>
        </div>
      </Show>
      <Show when={rows().some((r) => r.due < 0)}>
        <Badge tone="warning">Есть переплата — она уменьшит выплату, когда начислится следующая часть</Badge>
      </Show>
      <Show when={rates()}>
        {(r) => (
          <RatesSheet
            r={r()}
            onClose={() => setRates(null)}
            onDone={() => {
              setRates(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
      <Show when={entry()}>
        {(e) => (
          <EntrySheet
            r={e().r}
            month={month()}
            kind={e().kind}
            onClose={() => setEntry(null)}
            onDone={() => {
              setEntry(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
    </div>
  );
}
