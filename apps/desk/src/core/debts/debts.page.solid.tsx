/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { addDays, formatAgeDays, formatAgo, formatDate, formatPhone, formatUZS, plural, todayISO } from '../../shared/format';
import CustomerCard from '../customers/components/CustomerCard.solid';
import DataTable, { type Column } from '../../solid/shared/DataTable.solid';
import { useAuth } from '../../solid/shared/auth';
import { createDebounced, createLiveQuery, createMediaQuery, createStoredSignal } from '../../solid/shared/hooks';
import { Icon } from '../../solid/shared/icons.solid';
import { useLocation, useNavigate } from '../../solid/shared/router';
import { usePageRefresh, useSummary, useSummaryRefresh } from '../../solid/shared/summary';
import { buttonVariants } from '../../solid/components/ui/button.solid';
import { Avatar, AvatarFallback, NativeSelect, Progress, SkeletonBar } from '../../solid/components/ui/parts.solid';
import { Badge, Button, Chips, EmptyState, ErrorState, Menu, SearchBox, Segmented, Skeleton, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useToast } from '../../solid/shared/ui';
import Approvals from './components/Approvals.solid';
import { HistorySheet, NewDebtSheet, PaySheet } from './components/DebtSheets.solid';
import { TrustBadge } from './components/TrustBadge.solid';
import type { CallRow, Debtor } from './debts.types';
import * as debtsApi from './debts.api';

interface DebtorsResp {
  kpi: { activeTotal: number; debtorsCount: number; avgDebt: number };
  rows: Debtor[];
}
type Tab = 'approve' | 'calls' | 'active' | 'closed';
type PayTarget = Pick<Debtor, 'customerId' | 'name' | 'phone' | 'remaining'>;

function reminderText(r: CallRow, business: string) {
  return `Здравствуйте, ${r.name}! Напоминаем о долге ${formatUZS(r.balance)} в «${business}». Срок возврата был ${formatDate(r.dueDate)}. Спасибо!`;
}

/** Чем кончился последний звонок */
function reminderResult(r: CallRow): string {
  if (!r.lastReminderAt) return 'ещё не напоминали';
  const when = formatAgo(Date.now() - new Date(r.lastReminderAt).getTime());
  if (r.lastReminderOutcome === 'no_answer') return `не взял трубку · ${when}`;
  if (r.lastReminderOutcome === 'today') return `оплатит сегодня · ${when}`;
  if (r.lastReminderOutcome === 'promised') return `обещал к ${formatDate(r.lastReminderPromiseDate ?? r.dueDate)} · ${when}`;
  return `напоминали ${when}`;
}

/** Кому позвонить сегодня: срок наступил или прошёл. Живой (тема debts): оплатил — пропадает из списка сам */
function CallsList(props: { onHistory: (id: number) => void; onPay: (r: CallRow) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const data = createLiveQuery({ fetch: () => debtsApi.listCalls<{ businessName: string; rows: CallRow[] }>(), topics: ['debts'], pollMs: 60000, key: 'customerId' });
  usePageRefresh(() => data.refresh());
  const [promiseFor, setPromiseFor] = createSignal<number | null>(null);
  const mark = (id: number, channel: 'call' | 'sms', outcome?: 'no_answer' | 'today' | 'promised', promiseDate?: string) => {
    if (!can('debts.manage')) return;
    debtsApi
      .markReminded(id, { channel, outcome, promiseDate })
      .then(() => {
        setPromiseFor(null);
        void data.refresh();
      })
      .catch(() => toast.error('Не удалось записать результат звонка'));
  };
  return (
    <Show when={!data.error()} fallback={<ErrorState message={data.error()} onRetry={data.refresh} />}>
      <Show when={data.data()} fallback={<Skeleton lines={4} />}>
        <Show when={(data.data()?.rows ?? []).length > 0} fallback={<EmptyState icon="check" title="Звонить некому" text="Ни у кого не наступил срок возврата." />}>
          <div class={cn(cardList, cardListCols)}>
            <For each={data.data()!.rows}>
              {(r) => {
                const text = () => reminderText(r, data.data()?.businessName ?? '');
                return (
                  <div {...cardItem()} style={{ 'flex-direction': 'column', 'align-items': 'stretch' }}>
                    <div class="flex items-center gap-2">
                      <Avatar>
                        <AvatarFallback>{r.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <button type="button" class={itemMain} style={{ 'text-align': 'left' }} onClick={() => props.onHistory(r.customerId)}>
                        <div class={itemTitle}>{r.name}</div>
                        <div class={itemSub}>{r.phone ? formatPhone(r.phone) : 'без телефона'}</div>
                      </button>
                      <div class={itemSide}>
                        <b class="tabular-nums text-money-out print:text-black">{formatUZS(r.balance)}</b>
                        <span class="text-faint" style={{ 'font-size': '12px' }}>
                          срок {formatDate(r.dueDate)}
                        </span>
                      </div>
                    </div>
                    <div class="flex items-center gap-2 flex-wrap mt-3" style={{ gap: '6px' }}>
                      <Show when={r.overdueDays > 0} fallback={<Badge tone="warning">срок сегодня</Badge>}>
                        <Badge tone="danger" icon="clock">
                          просрочка {r.overdueDays} дн.
                        </Badge>
                      </Show>
                      <Show when={r.trustStatus !== 'normal'}>
                        <TrustBadge status={r.trustStatus} />
                      </Show>
                      <span class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                        {reminderResult(r)}
                        {r.lastPaymentAt ? ` · платил ${formatDate(r.lastPaymentAt)}` : ''}
                      </span>
                    </div>
                    <div class="mt-2.5 flex gap-2 [&_[data-slot=button]]:flex-1" style={{ 'flex-wrap': 'wrap' }}>
                      <Show when={r.phone}>
                        <a data-slot="button" class={buttonVariants({ variant: 'success', size: 'sm' })} style={{ 'text-decoration': 'none' }} href={`tel:${r.phone}`} onClick={() => mark(r.customerId, 'call')}>
                          <Icon name="phone" size={16} /> Позвонить
                        </a>
                        <a data-slot="button" class={buttonVariants({ variant: 'secondary', size: 'sm' })} style={{ 'text-decoration': 'none' }} href={`sms:${r.phone}?&body=${encodeURIComponent(text())}`} onClick={() => mark(r.customerId, 'sms')}>
                          <Icon name="send" size={16} /> SMS
                        </a>
                      </Show>
                      <Button
                        tone="ghost"
                        size="sm"
                        icon="copy"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(text());
                            toast.success('Текст напоминания скопирован');
                          } catch {
                            toast.error('Не удалось скопировать');
                          }
                        }}
                      >
                        Текст
                      </Button>
                      <Show when={can('debts.manage')}>
                        <Button tone="ghost" size="sm" icon="cash" onClick={() => props.onPay(r)}>
                          Оплата
                        </Button>
                        <Button tone="ghost" size="sm" onClick={() => mark(r.customerId, 'call', 'no_answer')}>
                          Не взял трубку
                        </Button>
                        <Button tone="ghost" size="sm" onClick={() => mark(r.customerId, 'call', 'today')}>
                          Оплатит сегодня
                        </Button>
                        <Button tone="ghost" size="sm" onClick={() => setPromiseFor(promiseFor() === r.customerId ? null : r.customerId)}>
                          Обещал дату
                        </Button>
                      </Show>
                    </div>
                    <Show when={promiseFor() === r.customerId}>
                      <div class="mt-2">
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
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
    </Show>
  );
}

/**
 * Должники: утверждение погашений, кому позвонить, активные и закрытые долги (карточки или таблица), карточка клиента
 * рядом со списком. Живые данные (темы debts и customers): долг, записанный на кассе, и оплата долга с другого
 * устройства видны сразу — раньше список спрашивал сервер раз в 30 секунд; опрос остался запасным.
 */
export default function DebtorsPage() {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const refreshSummary = useSummaryRefresh();
  const summary = useSummary();
  const location = useLocation();
  const navigate = useNavigate();
  const canApprove = () => can('debts.approve');
  const tab = (): Tab => {
    const t = new URLSearchParams(location().search).get('tab') as Tab;
    return (['approve', 'calls', 'active', 'closed'] as Tab[]).includes(t) && (t !== 'approve' || canApprove()) ? t : 'active';
  };
  const setTab = (t: Tab) => navigate(`${location().pathname}?tab=${t}`, { replace: true });
  const unapproved = () => summary()?.debts.unapprovedCount ?? 0;
  const [q, setQ] = createSignal('');
  const [sort, setSort] = createSignal('amount');
  const dq = createDebounced(q, 300);
  const source = createMemo(() => `${tab() === 'closed' ? 'closed' : 'active'}|${sort()}|${dq()}`);
  const data = createLiveQuery({
    source,
    fetch: (key) => {
      // «статус|сортировка|поиск»; в поиске сам может быть «|» — берём всё после второго разделителя
      const [status, s] = key.split('|');
      return debtsApi.listDebtors<DebtorsResp>(status, s, encodeURIComponent(key.slice(status.length + s.length + 2)));
    },
    topics: ['debts', 'customers'],
    pollMs: 30000,
    key: 'customerId',
  });
  const [sheet, setSheet] = createSignal<'new' | null>(null);
  const [paying, setPaying] = createSignal<PayTarget | null>(null);
  const [history, setHistory] = createSignal<number | null>(null);
  const [card, setCard] = createSignal<number | null>(null);
  /** «+ Долг» прямо в карточке должника — записать ещё долг этому клиенту */
  const [adding, setAdding] = createSignal<Debtor | null>(null);
  const reload = async () => {
    await Promise.all([data.refresh(), refreshSummary()]);
  };
  usePageRefresh(reload);
  const k = () => data.data()?.kpi;
  const manage = () => can('debts.manage');
  const desktop = createMediaQuery('(min-width: 1024px)');
  const [view, setView] = createStoredSignal<'cards' | 'table'>('tillo.debtors.view', 'cards');
  const asTable = () => desktop() && view() === 'table';
  const rows = () => data.data()?.rows ?? [];
  const writeOff = async (d: Debtor) => {
    const wl = user()?.writeoffLimit;
    const c = await confirm({
      title: `Списать ${formatUZS(d.remaining)}?`,
      message: `Долг «${d.name}» уйдёт в историю и аудит. Ваш лимит списания: ${wl === null ? 'без лимита' : formatUZS(wl ?? 0)}.`,
      confirmText: 'Списать',
      danger: true,
      reason: { label: 'Причина *', required: true },
    });
    if (!c.ok) return;
    const r = await run(() => debtsApi.writeOff(d.customerId, { reason: c.reason }), { success: 'Долг списан' });
    if (r) void reload();
  };
  const pay = (d: PayTarget) => setPaying({ customerId: d.customerId, name: d.name, phone: d.phone, remaining: d.remaining });
  const statusBadges = (d: Debtor): JSX.Element => {
    const overdue = () => d.dueDate && d.remaining > 0 && new Date(d.dueDate) < new Date(todayISO());
    return (
      <>
        <Show when={d.remaining > 0} fallback={<Badge tone="success">Закрыт</Badge>}>
          <Show when={d.paid > 0} fallback={<Badge tone="danger">Не оплачен</Badge>}>
            <Badge tone="warning">Частично</Badge>
          </Show>
        </Show>
        <Show when={d.paid > 0}>
          <Show
            when={d.unapproved > 0}
            fallback={
              <Badge tone="success" icon="check">
                утверждено
              </Badge>
            }
          >
            <Badge tone="warning" icon="clock">
              не утверждено: {d.unapproved}
            </Badge>
          </Show>
        </Show>
        <Show when={d.remaining > 0 && d.oldestAt}>
          <Show
            when={overdue()}
            fallback={
              <Badge tone="neutral" icon="clock">
                висит {formatAgeDays(d.oldestAt!)}
              </Badge>
            }
          >
            <Badge tone="danger" icon="clock">
              просрочен · {formatAgeDays(d.oldestAt!)}
            </Badge>
          </Show>
        </Show>
      </>
    );
  };
  const columns = (): Column<Debtor>[] => [
    {
      key: 'name',
      title: 'Клиент',
      render: (d) => (
        <span class="inline-flex min-w-0 items-center gap-2.5">
          <Avatar class="size-8 text-[13px]">
            <AvatarFallback>{d.name.slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <span>
            <b>{d.name}</b>
            <br />
            <span class="text-faint tabular-nums" style={{ 'font-size': '12px' }}>
              {d.phone ? formatPhone(d.phone) : 'без телефона'}
            </span>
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
          <b class={`tabular-nums ${d.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(d.remaining)}</b>
          <br />
          <span class="text-faint" style={{ 'font-size': '12px' }}>
            из {formatUZS(d.amount)}
          </span>
        </span>
      ),
    },
    {
      key: 'pct',
      title: 'Оплачено',
      width: '170px',
      render: (d) => {
        const pct = () => (d.amount > 0 ? Math.round(((d.paid + d.writtenOff) / d.amount) * 100) : 0);
        return (
          <span class="flex items-center gap-2">
            <Progress value={pct()} class="min-w-[60px] flex-1" />
            <span class="text-faint tabular-nums">{pct()}%</span>
          </span>
        );
      },
    },
    {
      key: 'st',
      title: 'Статус',
      render: (d) => (
        <span class="flex items-center gap-2 flex-wrap" style={{ gap: '4px' }}>
          {statusBadges(d)}
        </span>
      ),
    },
    {
      key: 'last',
      title: 'Последний долг',
      width: '190px',
      render: (d) => (
        <span class="text-faint">
          {d.createdBy ?? '—'} · {formatDate(d.lastAt)}
        </span>
      ),
    },
    {
      key: 'act',
      title: '',
      align: 'right',
      width: '1%',
      render: (d) => (
        <span class="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
          <Show when={manage() && d.remaining > 0}>
            <Button tone="success" size="sm" icon="cash" onClick={() => pay(d)} title="Принять оплату долга">
              Оплата
            </Button>
          </Show>
          <Show when={manage() && tab() === 'active'}>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => setAdding(d)} title={`Записать ещё долг: ${d.name}`} aria-label={`Записать ещё долг: ${d.name}`} />
          </Show>
          <Button tone="secondary" size="sm" icon="history" onClick={() => setHistory(d.customerId)} title="История долгов и оплат" aria-label="История долгов и оплат" />
          <Show when={manage() && d.remaining > 0}>
            <Menu label={d.name} items={[{ label: 'Списать долг', icon: 'undo', danger: true, onClick: () => void writeOff(d) }]} />
          </Show>
        </span>
      ),
    },
  ];

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={reload}>
        <Show when={manage()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setSheet('new')}>
            Долг
          </Button>
        </Show>
      </Toolbar>
      {/* Итог одной строкой: сколько должны, сколько людей, кому пора звонить (нажимается — список «Позвонить») */}
      <Show when={k()} fallback={<SkeletonBar style={{ height: '28px', 'max-width': '420px' }} />}>
        {(kk) => (
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <b class={cn('font-mono text-[24px] leading-[1.15] font-extrabold tabular-nums', kk().activeTotal > 0 ? 'text-money-out' : 'text-money-in')}>{formatUZS(kk().activeTotal)}</b>
            <span class="text-muted-foreground">
              {kk().debtorsCount} {plural(kk().debtorsCount, 'должник', 'должника', 'должников')}
            </span>
            <Show when={(summary()?.debts.dueCount ?? 0) > 0}>
              <button type="button" class="-my-3 py-3 font-semibold text-money-debt underline-offset-4 hover:underline" onClick={() => setTab('calls')}>
                · {summary()!.debts.dueCount} пора позвонить
              </button>
            </Show>
          </div>
        )}
      </Show>

      <div class="mt-3 flex flex-col gap-2.5">
        {/* Вкладки и вид списка — одной строкой; поиск и сортировка — второй, компактно */}
        <div class="flex min-w-0 items-center gap-2.5">
          <Chips
            scroll
            class="min-w-0 flex-1"
            value={tab()}
            onChange={setTab}
            options={[
              ...(canApprove() ? [{ value: 'approve' as Tab, label: unapproved() ? `Утвердить · ${unapproved()}` : 'Утвердить' }] : []),
              { value: 'calls' as Tab, label: 'Позвонить' },
              { value: 'active' as Tab, label: 'Активные' },
              { value: 'closed' as Tab, label: 'Закрытые' },
            ]}
          />
          <Show when={desktop() && (tab() === 'active' || tab() === 'closed')}>
            <Segmented
              value={view()}
              onChange={setView}
              options={[
                { value: 'cards', label: 'Карточки' },
                { value: 'table', label: 'Таблица' },
              ]}
            />
          </Show>
        </div>
        <Show when={tab() === 'active' || tab() === 'closed'}>
          <div class="flex flex-col gap-2.5 min-[560px]:flex-row min-[560px]:items-center">
            <SearchBox type="search" class="min-w-0 flex-1 min-[560px]:max-w-[420px]" value={q()} placeholder="Имя или конец телефона" onInput={(e) => setQ(e.currentTarget.value)} />
            <div class="min-[560px]:w-[240px] min-[560px]:shrink-0">
              <NativeSelect value={sort()} onChange={(e) => setSort(e.currentTarget.value)} aria-label="Сортировка">
                <option value="amount">Крупные долги сверху</option>
                <option value="age">Старые сверху</option>
                <option value="recent">Новые сверху</option>
                <option value="name">По имени</option>
              </NativeSelect>
            </div>
          </div>
        </Show>
      </div>

      <div class={cn('mt-3', card() !== null && 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)] lg:items-start lg:gap-4')}>
        <div class={cn(card() !== null && 'max-lg:hidden')}>
          <Show when={tab() === 'approve'}>
            <div class="mt-3">
              <Approvals onHistory={setCard} />
            </div>
          </Show>
          <Show when={tab() === 'calls'}>
            <div class="mt-3">
              <CallsList onHistory={setCard} onPay={(r) => pay({ customerId: r.customerId, name: r.name, phone: r.phone, remaining: r.balance })} />
            </div>
          </Show>
          <Show when={tab() === 'active' || tab() === 'closed'}>
            <Show when={data.error()}>
              <div class="mt-3">
                <ErrorState message={data.error()} onRetry={data.refresh} />
              </div>
            </Show>
            <div class={asTable() ? 'mt-3' : cn(cardList, cardListCols, 'mt-3')}>
              <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={5} />}>
                <Show when={rows().length > 0} fallback={<EmptyState icon="check" title={tab() === 'active' ? 'Активных должников нет' : 'Закрытых долгов нет'} text={tab() === 'active' && manage() ? 'Запишите долг кнопкой «+ Долг».' : undefined} />}>
                  <Show
                    when={asTable()}
                    fallback={
                      <For each={rows()}>
                        {(d) => (
                          <div {...cardItem({ debtor: true })}>
                            <div class="flex items-center gap-2">
                              <button type="button" class="flex min-h-10 min-w-0 flex-1 items-center gap-3 rounded-md text-left" onClick={() => setCard(d.customerId)} aria-label={`Карточка: ${d.name}`}>
                                <Avatar>
                                  <AvatarFallback>{d.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                                </Avatar>
                                <span class={itemMain}>
                                  <span class={itemTitle}>{d.name}</span>
                                  <span class={cn(itemSub, 'block')}>{d.phone ? formatPhone(d.phone) : 'без телефона'}</span>
                                </span>
                              </button>
                              <div class={itemSide}>
                                <b class={`tabular-nums ${d.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(d.remaining)}</b>
                                <span class="text-faint" style={{ 'font-size': '12px' }}>
                                  оплачено {formatUZS(d.paid)}
                                </span>
                              </div>
                              <Show when={manage() && d.remaining > 0}>
                                <Menu label={d.name} items={[{ label: 'Списать долг', icon: 'undo', danger: true, onClick: () => void writeOff(d) }]} />
                              </Show>
                            </div>
                            <div class="flex items-center gap-2 flex-wrap" style={{ gap: '4px' }}>
                              {statusBadges(d)}
                            </div>
                            <div class="mt-auto flex justify-end gap-1.5 pt-0.5 [&_[data-slot=button]]:min-w-0 [&_[data-slot=button]]:flex-[1_1_0] [&_[data-slot=button]]:px-2 [&_[data-slot=button]:only-child]:flex-[0_0_auto] [&_[data-slot=button]:only-child]:px-3 max-[481px]:[&_[data-slot=button]:not(.keep-icon)_.icon]:hidden">
                              <Show when={manage() && d.remaining > 0}>
                                <Button tone="success" size="sm" icon="cash" onClick={() => pay(d)} title="Принять оплату долга">
                                  Оплата
                                </Button>
                              </Show>
                              <Show when={manage() && tab() === 'active'}>
                                <Button tone="secondary" size="sm" icon="plus" class="keep-icon" onClick={() => setAdding(d)} title={`Записать ещё долг: ${d.name}`}>
                                  Долг
                                </Button>
                              </Show>
                              <Button tone="secondary" size="sm" icon="history" onClick={() => setHistory(d.customerId)} title="История долгов и оплат">
                                История
                              </Button>
                            </div>
                          </div>
                        )}
                      </For>
                    }
                  >
                    <DataTable caption="Должники" rows={rows()} rowKey={(d) => d.customerId} onOpen={(d) => setCard(d.customerId)} rowClass={(d) => (d.customerId === card() ? 'bg-[var(--accent-soft)]' : '')} columns={columns()} />
                  </Show>
                </Show>
              </Show>
            </div>
          </Show>
        </div>
        <Show when={card()} keyed>
          {(id) => <CustomerCard inline customerId={id} onClose={() => setCard(null)} onChanged={() => void reload()} />}
        </Show>
      </div>

      <Show when={sheet() === 'new'}>
        <NewDebtSheet
          onClose={() => setSheet(null)}
          onDone={() => {
            setSheet(null);
            void reload();
          }}
        />
      </Show>
      <Show when={paying()}>
        {(p) => (
          <PaySheet
            d={p()}
            onClose={() => setPaying(null)}
            onDone={() => {
              setPaying(null);
              void reload();
            }}
          />
        )}
      </Show>
      <Show when={history()}>
        {(id) => <HistorySheet customerId={id()} onClose={() => setHistory(null)} onChanged={() => void reload()} />}
      </Show>
      <Show when={adding()}>
        {(a) => (
          <NewDebtSheet
            initial={{ customerId: a().customerId, customerName: a().name, phone: a().phone }}
            onClose={() => setAdding(null)}
            onDone={() => {
              setAdding(null);
              void reload();
            }}
          />
        )}
      </Show>
    </div>
  );
}
