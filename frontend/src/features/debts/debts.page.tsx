import { useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { useDebounced, useMediaQuery, usePolling, useStoredState } from '../../shared/hooks';
import { addDays, formatAgeDays, formatAgo, formatDate, formatPhone, formatUZS, todayISO } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, Menu, SearchBox, Segmented, Skeleton, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useToast, kpi, kpiLabel, kpiValue } from '../../shared/ui';
import type { CallRow, Debtor } from '../../shared/types';
import { TrustBadge } from './components/Credit';
import Approvals from './components/Approvals';
import { CustomerCard } from '../customers';
import { HistorySheet, NewDebtSheet, PaySheet } from './components/DebtSheets';
import DataTable from '../../shared/DataTable';
import { useSearchParams } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton as SkeletonBar } from '@/components/ui/skeleton';
import { Alert } from '@/components/ui/alert';
import { NativeSelect } from '@/components/ui/native-select';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Progress } from '@/components/ui/progress';

interface DebtorsResp {
  kpi: { activeTotal: number; debtorsCount: number; avgDebt: number };
  rows: Debtor[];
}

function reminderText(r: CallRow, club: string) {
  return `Здравствуйте, ${r.name}! Напоминаем о долге ${formatUZS(r.balance)} в «${club}». Срок возврата был ${formatDate(r.dueDate)}. Спасибо!`;
}

/** Кому позвонить сегодня: срок наступил или прошёл */
function reminderResult(r: CallRow): string {
  if (!r.lastReminderAt) return 'ещё не напоминали';
  const when = formatAgo(Date.now() - new Date(r.lastReminderAt).getTime());
  if (r.lastReminderOutcome === 'no_answer') return `не взял трубку · ${when}`;
  if (r.lastReminderOutcome === 'today') return `оплатит сегодня · ${when}`;
  if (r.lastReminderOutcome === 'promised') return `обещал к ${formatDate(r.lastReminderPromiseDate ?? r.dueDate)} · ${when}`;
  return `напоминали ${when}`;
}

function CallsList({ onHistory, onPay }: { onHistory: (id: number) => void; onPay: (r: CallRow) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const data = usePolling(() => api<{ clubName: string; rows: CallRow[] }>('/api/debts/calls'), 60000);
  usePageRefresh(data.refresh);
  const [promiseFor, setPromiseFor] = useState<number | null>(null);
  const mark = (id: number, channel: 'call' | 'sms', outcome?: 'no_answer' | 'today' | 'promised', promiseDate?: string) => {
    if (!can('debts.manage')) return;
    api(`/api/debts/customers/${id}/reminded`, { method: 'POST', body: { channel, outcome, promiseDate } })
      .then(() => {
        setPromiseFor(null);
        data.refresh();
      })
      .catch(() => toast.error('Не удалось записать результат звонка'));
  };
  if (data.error) return <ErrorState message={data.error} onRetry={data.refresh} />;
  if (!data.data) return <Skeleton lines={4} />;
  const rows = data.data.rows;
  if (rows.length === 0) return <EmptyState icon="check" title="Звонить некому" text="Ни у кого не наступил срок возврата." />;
  return (
    <div className={cn(cardList, cardListCols)}>
      {rows.map((r) => {
        const text = reminderText(r, data.data!.clubName);
        return (
          <div {...cardItem()} key={r.customerId} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="flex items-center gap-2">
              <Avatar><AvatarFallback>{r.name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
              <button type="button" className={itemMain} style={{ textAlign: 'left' }} onClick={() => onHistory(r.customerId)}>
                <div className={itemTitle}>{r.name}</div>
                <div className={itemSub}>{r.phone ? formatPhone(r.phone) : 'без телефона'}</div>
              </button>
              <div className={itemSide}>
                <b className="tabular-nums text-money-out print:text-black">{formatUZS(r.balance)}</b>
                <span className="text-faint" style={{ fontSize: 12 }}>срок {formatDate(r.dueDate)}</span>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap mt-3" style={{ gap: 6 }}>
              {r.overdueDays > 0 ? <Badge tone="danger" icon="clock">просрочка {r.overdueDays} дн.</Badge> : <Badge tone="warning">срок сегодня</Badge>}
              {r.trustStatus !== 'normal' && <TrustBadge status={r.trustStatus} />}
              <span className="text-muted-foreground" style={{ fontSize: 13 }}>
                {reminderResult(r)}
                {r.lastPaymentAt ? ` · платил ${formatDate(r.lastPaymentAt)}` : ''}
              </span>
            </div>
            <div className="mt-2.5 flex gap-2 [&_[data-slot=button]]:flex-1" style={{ flexWrap: 'wrap' }}>
              {r.phone && (
                <>
                  <a data-slot="button" className={buttonVariants({ variant: 'success', size: 'sm' })} style={{ textDecoration: 'none' }} href={`tel:${r.phone}`} onClick={() => mark(r.customerId, 'call')}>
                    <Icon name="phone" size={16} /> Позвонить
                  </a>
                  <a data-slot="button" className={buttonVariants({ variant: 'secondary', size: 'sm' })} style={{ textDecoration: 'none' }} href={`sms:${r.phone}?&body=${encodeURIComponent(text)}`} onClick={() => mark(r.customerId, 'sms')}>
                    <Icon name="send" size={16} /> SMS
                  </a>
                </>
              )}
              <Button
                tone="ghost"
                size="sm"
                icon="copy"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text);
                    toast.success('Текст напоминания скопирован');
                  } catch {
                    toast.error('Не удалось скопировать');
                  }
                }}
              >
                Текст
              </Button>
              {can('debts.manage') && (
                <Button tone="ghost" size="sm" icon="cash" onClick={() => onPay(r)}>
                  Оплата
                </Button>
              )}
              {can('debts.manage') && (
                <>
                  <Button tone="ghost" size="sm" onClick={() => mark(r.customerId, 'call', 'no_answer')}>
                    Не взял трубку
                  </Button>
                  <Button tone="ghost" size="sm" onClick={() => mark(r.customerId, 'call', 'today')}>
                    Оплатит сегодня
                  </Button>
                  <Button tone="ghost" size="sm" onClick={() => setPromiseFor(promiseFor === r.customerId ? null : r.customerId)}>
                    Обещал дату
                  </Button>
                </>
              )}
            </div>
            {promiseFor === r.customerId && (
              <div className="mt-2">
                <Chips
                  value=""
                  onChange={(date) => date && mark(r.customerId, 'call', 'promised', date)}
                  options={[
                    { value: todayISO(), label: 'Сегодня' },
                    { value: addDays(todayISO(), 1), label: 'Завтра' },
                    { value: addDays(todayISO(), 7), label: '+7 дней' },
                  ]}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function DebtorsPage() {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const { refresh: refreshSummary } = useSummary();
  type Tab = 'approve' | 'calls' | 'active' | 'closed';
  const [params, setParams] = useSearchParams();
  const canApprove = can('debts.approve');
  const tab: Tab = (['approve', 'calls', 'active', 'closed'] as Tab[]).includes(params.get('tab') as Tab) && (params.get('tab') !== 'approve' || canApprove) ? (params.get('tab') as Tab) : 'active';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const { summary } = useSummary();
  const unapproved = summary?.debts.unapprovedCount ?? 0;
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('amount');
  const dq = useDebounced(q, 300);
  const data = usePolling(() => api<DebtorsResp>(`/api/debts/debtors?status=${tab === 'closed' ? 'closed' : 'active'}&sort=${sort}&q=${encodeURIComponent(dq)}`), 30000, [tab, sort, dq]);
  const [sheet, setSheet] = useState<'new' | null>(null);
  const [paying, setPaying] = useState<Pick<Debtor, 'customerId' | 'name' | 'phone' | 'remaining'> | null>(null);
  const [history, setHistory] = useState<number | null>(null);
  const [card, setCard] = useState<number | null>(null);
  /** «+ Долг» прямо в карточке должника — записать ещё долг этому клиенту */
  const [adding, setAdding] = useState<Debtor | null>(null);
  const reload = async () => {
    await Promise.all([data.refresh(), refreshSummary()]);
  };
  usePageRefresh(reload);
  const k = data.data?.kpi;
  const manage = can('debts.manage');
  const desktop = useMediaQuery('(min-width: 1024px)');
  const [view, setView] = useStoredState<'cards' | 'table'>('tillo.debtors.view', 'cards');
  const asTable = desktop && view === 'table';
  const writeOff = async (d: Debtor) => {
    const c = await confirm({
      title: `Списать ${formatUZS(d.remaining)}?`,
      message: `Долг «${d.name}» уйдёт в историю и аудит. Ваш лимит списания: ${user?.writeoffLimit === null ? 'без лимита' : formatUZS(user?.writeoffLimit ?? 0)}.`,
      confirmText: 'Списать',
      danger: true,
      reason: { label: 'Причина *', required: true },
    });
    if (!c.ok) return;
    const r = await run(() => api(`/api/debts/customers/${d.customerId}/writeoff`, { method: 'POST', body: { reason: c.reason } }), { success: 'Долг списан' });
    if (r) reload();
  };
  const statusBadges = (d: Debtor) => {
    const overdue = d.dueDate && d.remaining > 0 && new Date(d.dueDate) < new Date(todayISO());
    return (
      <>
        {d.remaining > 0 ? (d.paid > 0 ? <Badge tone="warning">Частично</Badge> : <Badge tone="danger">Не оплачен</Badge>) : <Badge tone="success">Закрыт</Badge>}
        {d.paid > 0 && (d.unapproved > 0 ? <Badge tone="warning" icon="clock">не утверждено: {d.unapproved}</Badge> : <Badge tone="success" icon="check">утверждено</Badge>)}
        {d.remaining > 0 && d.oldestAt && (overdue ? <Badge tone="danger" icon="clock">просрочен · {formatAgeDays(d.oldestAt)}</Badge> : <Badge tone="neutral" icon="clock">висит {formatAgeDays(d.oldestAt)}</Badge>)}
      </>
    );
  };

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={reload}>
        {manage && (
          <Button tone="primary" size="sm" icon="plus" onClick={() => setSheet('new')}>
            Долг
          </Button>
        )}
      </Toolbar>
      <div className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-3">
        <div className={cn(kpi('out'), 'col-span-2 min-[720px]:col-span-1')}><span className={kpiLabel}>Всего активного долга</span>{k ? <span className={kpiValue}>{formatUZS(k.activeTotal)}</span> : <SkeletonBar style={{ height: 24 }} />}</div>
        <div className={kpi()}><span className={kpiLabel}>Должников</span>{k ? <span className={kpiValue}>{k.debtorsCount}</span> : <SkeletonBar style={{ height: 24 }} />}</div>
        <div className={kpi('debt')}><span className={kpiLabel}>Срок наступил</span>{summary ? <span className={kpiValue}>{summary.debts.dueCount}</span> : <SkeletonBar style={{ height: 24 }} />}</div>
      </div>
      {k && k.activeTotal > 0 && (
        <Alert variant="warning" className="mt-3">
          <Icon name="alert" size={20} />
          <span>Всего непогашено по системе: <b className="text-money-debt print:text-black">{formatUZS(k.activeTotal)}</b> ({k.debtorsCount} клиентов)</span>
        </Alert>
      )}

      <div className="mt-3 flex flex-col gap-2.5">
        {/* Вкладки и вид списка — одной строкой; поиск и сортировка — второй, компактно */}
        <div className="flex min-w-0 items-center gap-2.5">
          <Chips scroll className="min-w-0 flex-1" value={tab} onChange={setTab} options={[
            ...(canApprove ? [{ value: 'approve' as Tab, label: unapproved ? `Утвердить · ${unapproved}` : 'Утвердить' }] : []),
            { value: 'calls' as Tab, label: 'Позвонить' },
            { value: 'active' as Tab, label: 'Активные' },
            { value: 'closed' as Tab, label: 'Закрытые' },
          ]} />
          {desktop && (tab === 'active' || tab === 'closed') && (
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: 'cards', label: 'Карточки' },
                { value: 'table', label: 'Таблица' },
              ]}
            />
          )}
        </div>
        {(tab === 'active' || tab === 'closed') && (
          <div className="flex flex-col gap-2.5 min-[560px]:flex-row min-[560px]:items-center">
            <SearchBox type="search" className="min-w-0 flex-1 min-[560px]:max-w-[420px]" value={q} placeholder="Имя или конец телефона" onChange={(e) => setQ(e.target.value)} />
            <div className="min-[560px]:w-[240px] min-[560px]:shrink-0">
              <NativeSelect value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Сортировка">
                <option value="amount">Крупные долги сверху</option>
                <option value="age">Старые сверху</option>
                <option value="recent">Новые сверху</option>
                <option value="name">По имени</option>
              </NativeSelect>
            </div>
          </div>
        )}
      </div>

      <div className={cn('mt-3', card !== null && 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)] lg:items-start lg:gap-4')}>
      <div className={cn(card !== null && 'max-lg:hidden')}>
      {tab === 'approve' && (
        <div className="mt-3">
          <Approvals onHistory={setCard} />
        </div>
      )}
      {tab === 'calls' && (
        <div className="mt-3">
          <CallsList onHistory={setCard} onPay={(r) => setPaying({ customerId: r.customerId, name: r.name, phone: r.phone, remaining: r.balance })} />
        </div>
      )}
      {(tab === 'active' || tab === 'closed') && data.error && <div className="mt-3"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      {(tab === 'active' || tab === 'closed') && <div className={asTable ? 'mt-3' : cn(cardList, cardListCols, 'mt-3')}>
        {data.loading && !data.data ? (
          <Skeleton lines={5} />
        ) : (data.data?.rows ?? []).length === 0 ? (
          <EmptyState icon="check" title={tab === 'active' ? 'Активных должников нет' : 'Закрытых долгов нет'} text={tab === 'active' && manage ? 'Запишите долг кнопкой «+ Долг».' : undefined} />
        ) : asTable ? (
          <DataTable
            caption="Должники"
            rows={data.data?.rows ?? []}
            rowKey={(d) => d.customerId}
            onOpen={(d) => setCard(d.customerId)}
            rowClass={(d) => (d.customerId === card ? 'bg-[var(--accent-soft)]' : '')}
            columns={[
              {
                key: 'name',
                title: 'Клиент',
                render: (d) => (
                  <span className="inline-flex min-w-0 items-center gap-2.5">
                    <Avatar className="size-8 text-[13px]"><AvatarFallback>{d.name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
                    <span>
                      <b>{d.name}</b>
                      <br />
                      <span className="text-faint tabular-nums" style={{ fontSize: 12 }}>{d.phone ? formatPhone(d.phone) : 'без телефона'}</span>
                    </span>
                  </span>
                ),
              },
              {
                key: 'rem',
                title: 'Осталось',
                align: 'right',
                width: '150px',
                render: (d) => (
                  <span>
                    <b className={`tabular-nums ${d.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(d.remaining)}</b>
                    <br />
                    <span className="text-faint" style={{ fontSize: 12 }}>из {formatUZS(d.amount)}</span>
                  </span>
                ),
              },
              {
                key: 'pct',
                title: 'Оплачено',
                width: '170px',
                render: (d) => {
                  const pct = d.amount > 0 ? Math.round(((d.paid + d.writtenOff) / d.amount) * 100) : 0;
                  return (
                    <span className="flex items-center gap-2">
                      <Progress value={pct} className="min-w-[60px] flex-1" />
                      <span className="text-faint tabular-nums">{pct}%</span>
                    </span>
                  );
                },
              },
              { key: 'st', title: 'Статус', render: (d) => <span className="flex items-center gap-2 flex-wrap" style={{ gap: 4 }}>{statusBadges(d)}</span> },
              { key: 'last', title: 'Последний долг', width: '190px', render: (d) => <span className="text-faint">{d.createdBy ?? '—'} · {formatDate(d.lastAt)}</span> },
              {
                key: 'act',
                title: '',
                align: 'right',
                width: '1%',
                render: (d) => (
                  <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                    {manage && d.remaining > 0 && (
                      <Button tone="success" size="sm" icon="cash" onClick={() => setPaying(d)} title="Принять оплату долга">
                        Оплата
                      </Button>
                    )}
                    {manage && tab === 'active' && <Button tone="secondary" size="sm" icon="plus" onClick={() => setAdding(d)} title={`Записать ещё долг: ${d.name}`} aria-label={`Записать ещё долг: ${d.name}`} />}
                    <Button tone="secondary" size="sm" icon="history" onClick={() => setHistory(d.customerId)} title="История долгов и оплат" aria-label="История долгов и оплат" />
                    {manage && d.remaining > 0 && <Menu label={d.name} items={[{ label: 'Списать долг', icon: 'undo', danger: true, onClick: () => writeOff(d) }]} />}
                  </span>
                ),
              },
            ]}
          />
        ) : (
          (data.data?.rows ?? []).map((d) => {
            return (
              <div {...cardItem({ debtor: true })} key={d.customerId}>
                <div className="flex items-center gap-2">
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left" onClick={() => setCard(d.customerId)} aria-label={`Карточка: ${d.name}`}>
                    <Avatar><AvatarFallback>{d.name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
                    <span className={itemMain}>
                      <span className={itemTitle}>{d.name}</span>
                      <span className={cn(itemSub, 'block')}>{d.phone ? formatPhone(d.phone) : 'без телефона'}</span>
                    </span>
                  </button>
                  <div className={itemSide}>
                    <b className={`tabular-nums ${d.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(d.remaining)}</b>
                    <span className="text-faint" style={{ fontSize: 12 }}>оплачено {formatUZS(d.paid)}</span>
                  </div>
                  {manage && d.remaining > 0 && (
                    <Menu
                      label={d.name}
                      items={[
                        {
                          label: 'Списать долг',
                          icon: 'undo',
                          danger: true,
                          onClick: () => writeOff(d),
                        },
                      ]}
                    />
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap" style={{ gap: 4 }}>{statusBadges(d)}</div>
                <div className="mt-auto flex gap-1.5 pt-0.5 [&_[data-slot=button]]:min-w-0 [&_[data-slot=button]]:flex-[1_1_0] [&_[data-slot=button]]:px-2 max-[481px]:[&_[data-slot=button]:not(.keep-icon)_.icon]:hidden">
                  {manage && d.remaining > 0 && (
                    <Button tone="success" size="sm" icon="cash" onClick={() => setPaying(d)} title="Принять оплату долга">
                      Оплата
                    </Button>
                  )}
                  {manage && tab === 'active' && (
                    <Button tone="secondary" size="sm" icon="plus" className="keep-icon" onClick={() => setAdding(d)} title={`Записать ещё долг: ${d.name}`}>
                      Долг
                    </Button>
                  )}
                  <Button tone="secondary" size="sm" icon="history" onClick={() => setHistory(d.customerId)} title="История долгов и оплат">
                    История
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>}
      </div>
      {card !== null && <CustomerCard inline customerId={card} onClose={() => setCard(null)} onChanged={reload} />}
      </div>

      {sheet === 'new' && <NewDebtSheet onClose={() => setSheet(null)} onDone={() => { setSheet(null); reload(); }} />}
      {paying && <PaySheet d={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); reload(); }} />}
      {history !== null && <HistorySheet customerId={history} onClose={() => setHistory(null)} onChanged={reload} />}
      {adding && (
        <NewDebtSheet
          initial={{ customerId: adding.customerId, customerName: adding.name, phone: adding.phone }}
          onClose={() => setAdding(null)}
          onDone={() => {
            setAdding(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
