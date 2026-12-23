import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { EXPENSE_LABELS, formatDateTime, formatTime, formatUZS } from '@/shared/format';
import { screens } from '@/shared/screens';
import type { ModuleKey } from '@/shared/types';
import ExpenseSheet from '@modules/expenses/components/ExpenseSheet.solid';
import type { Expense } from '@modules/expenses/expenses.types';
import { rpc } from '@/shared/rpc';
import { useAuth } from '@/solid/shared/auth';
import DataTable from '@/solid/shared/DataTable.solid';
import { createLiveQuery, createMediaQuery } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { useTerms } from '@/solid/shared/industry';
import { usePageRefresh, useSummaryRefresh } from '@/solid/shared/summary';
import { Card, CardTitle } from '@/solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, ErrorState, Money, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, kpi, kpiLabel, kpiSub, kpiValue, kvGrid, lineLabel, lineRow, lineStack, lineValue, sectionTitle } from '@/solid/shared/ui';
import OpenShiftSheet, { HANDOVER_TOPICS } from './components/OpenShiftSheet.solid';
import { HandoverNote } from './components/ShiftHandover.solid';
import { BarRevisionView, CashBlock, CashMoveSheet, CloseShiftSheet, ConfirmShiftSheet, Diff, ShiftModuleReports, ShiftReportSheet, createModuleLine } from './components/sheets.solid';
import { createCashLines } from '@/core/reports/reports.lines.solid';
import type { ShiftListRow, ShiftSummary } from './shifts.types';
import { currentShift, shiftHistory } from './shifts.data';

/**
 * Смена (как shift.page.tsx): открытая смена — выручка, касса, карта, расходы, инкассация, отчёты модулей; прошлые
 * смены — проверка и подтверждение. Живые данные: продажа, оплата сессии, расход или долг на другой кассе меняют
 * цифры смены сразу (раньше — опрос раз в 15 секунд), сданная кассиром смена появляется у владельца в «Прошлых сменах»
 * сама, а записка и чек-лист — у того, кто открывает следующую. Открытое окно сдачи смены тоже живое.
 */
export default function ShiftPage() {
  const { can, canAny, user, hasModule } = useAuth();
  const show = createModuleLine();
  const t = useTerms();
  const cash = createCashLines();
  const refreshSummary = useSummaryRefresh();
  const desktop = createMediaQuery('(min-width: 1024px)');
  // Части смены модулей: выручка направления, шапка, прошлые смены; on — модуль включён
  const mods = createMemo(() => screens().flatMap((x) => (x.shift ? [{ sh: x.shift, on: hasModule(x.module as ModuleKey) }] : [])));
  // Из чего выручка: направления модулей и продажи — одной строкой (полностью — в подсказке)
  const revenueText = (x: ShiftSummary) =>
    [
      ...mods()
        .flatMap((m) => (m.sh.revenue ? [{ order: m.sh.revenue.order, text: m.sh.revenue.text(x, m.on) }] : []))
        .sort((a, b) => a.order - b.order)
        .flatMap((m) => (m.text ? [m.text] : [])),
      `${t().sales.toLowerCase()} ${formatUZS(x.barRevenue)}`,
    ].join(' · ');
  const openHint = () => mods().find((x) => x.on && x.sh.openHint)?.sh.openHint ?? 'Откройте смену, чтобы принимать оплату. Касса начнёт считаться с этого момента.';
  const withExpenses = () => hasModule('expenses');
  const cur = createLiveQuery(currentShift);
  const s = () => cur.data()?.shift ?? null;
  const shiftId = () => s()?.id ?? null;
  // Модуль «Расходы» выключен — расходы смены не запрашиваем (сервер ответил бы «модуль выключен»)
  const expenses = createLiveQuery({
    source: () => [shiftId(), withExpenses() && canAny('expenses.manage', 'reports.view')] as const,
    fetch: ([id, on]): Promise<{ rows: Expense[] }> => (id && on ? rpc.expenses.list({ shiftId: id }) : Promise.resolve({ rows: [] })),
    topics: ['expenses', 'shifts'],
  });
  // Владелец и администратор видят все смены; кассир и оператор — свои (только просмотр)
  const history = createLiveQuery(shiftHistory);
  const manager = () => canAny('reports.view', 'shift.confirm');
  const [reportId, setReportId] = createSignal<number | null>(null);
  // Записка прошлой смены и чек-листы — видны всю смену, пока она открыта
  const handover = createLiveQuery({ source: shiftId, fetch: (id) => (id ? rpc.shifts.handover() : Promise.resolve(null)), topics: HANDOVER_TOPICS });
  const [sheet, setSheet] = createSignal<'open' | 'close' | 'expense' | 'cash' | null>(null);
  const [confirmId, setConfirmId] = createSignal<number | null>(null);

  const reloadAll = async () => {
    await Promise.all([cur.refresh(), expenses.refresh(), history.refresh(), refreshSummary()]);
  };
  usePageRefresh(reloadAll);
  /** Своё действие: живые данные обновят смену, сводке (шапка, значки меню) — сказать самим */
  const done = () => {
    setSheet(null);
    void refreshSummary();
  };
  const past = createMemo(() => (history.data() ?? []).filter((r) => r.status !== 'open'));
  const confirmRow = () => past().find((r) => r.id === confirmId());
  // Принятая смена окончательна; свою смену принимает другой человек
  const canConfirm = (r: ShiftListRow) => can('shift.confirm') && r.status !== 'confirmed' && (!!user()?.ownerWorks || (r.openedById !== user()?.id && r.closedById !== user()?.id));
  const statusBadge = (r: ShiftListRow) => (r.status === 'confirmed' ? <Badge tone="success">подтверждена</Badge> : <Badge tone="warning">ждёт подтверждения</Badge>);
  const kv = (k: string, v: JSX.Element) => (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );

  const pastShifts = () => (
    <>
      <div class={sectionTitle}>
        <Icon name="history" size={20} /> {manager() ? 'Прошлые смены' : 'Мои прошлые смены'}
      </div>
      <Show when={history.data() || !history.loading()} fallback={<Skeleton lines={3} />}>
        <Show when={past().length > 0} fallback={<EmptyState icon="history" title="Сданных смен пока нет" />}>
          <Show
            when={desktop()}
            fallback={
              <div class={cardList}>
                <For each={past()}>
                  {(r) => (
                    <button type="button" {...cardItem({ button: true })} onClick={() => (canConfirm(r) ? setConfirmId(r.id) : setReportId(r.id))}>
                      <div class={itemMain}>
                        <div class={itemTitle}>
                          Смена #{r.id} · {formatDateTime(r.closedAt)}
                        </div>
                        <div class={itemSub}>
                          {r.closedBy ?? '—'} · выручка {formatUZS(r.revenue ?? r.cashExpected + r.cardExpected)}
                          {mods()
                            .map((x) => x.sh.pastSub?.(r, x.on) ?? '')
                            .join('')}
                          {r.barShortage ? ` · товар: ${r.barShortage > 0 ? 'недостача' : 'излишек'} ${formatUZS(Math.abs(r.barShortage))}` : ''}
                        </div>
                      </div>
                      <div class={itemSide}>
                        <Diff value={r.discrepancy} />
                        {statusBadge(r)}
                      </div>
                    </button>
                  )}
                </For>
              </div>
            }
          >
            <DataTable
              rows={past()}
              rowKey={(r) => r.id}
              caption="Прошлые смены"
              expand={(r) => (
                <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,300px)] items-start gap-4">
                  <dl class={kvGrid}>
                    {kv('Открыта', `${formatDateTime(r.openedAt)} · ${r.openedBy ?? '—'}`)}
                    {kv('Закрыта', `${formatDateTime(r.closedAt)} · ${r.closedBy ?? '—'}`)}
                    {kv('Наличных на начало', formatUZS(r.cashStart))}
                    <Show when={r.cashLeft !== null && r.cashLeft !== r.cashStart}>
                      {kv('Прошлая смена оставила', `${formatUZS(r.cashLeft!)} — между сменами ${r.cashLeft! > r.cashStart ? 'взяли' : 'добавили'} ${formatUZS(Math.abs(r.cashLeft! - r.cashStart))}`)}
                    </Show>
                    {kv('Наличных по программе', formatUZS(r.cashExpected))}
                    {kv('Наличных по факту', r.cashActual === null ? '—' : formatUZS(r.cashActual))}
                    {kv('Карта', formatUZS(r.cardExpected))}
                    <For each={mods().flatMap((x) => x.sh.pastRows?.(r, x.on) ?? [])}>{([k, v]) => kv(k, v)}</For>
                    <Show when={r.confirmedBy}>{kv('Подтвердил', `${r.confirmedBy} · ${formatDateTime(r.confirmedAt)}`)}</Show>
                    <Show when={r.note}>{kv('Комментарий', r.note)}</Show>
                    <Show when={r.checklist.open.length + r.checklist.close.length > 0}>
                      {kv('Чек-лист', `открытие ${r.checklist.open.length} · закрытие ${r.checklist.close.length} отмечено`)}
                    </Show>
                  </dl>
                  <div class="flex flex-col gap-2.5">
                    <Show when={r.handoverNote}>
                      <HandoverNote note={{ shiftId: r.id, text: r.handoverNote, by: r.closedBy, closedAt: r.closedAt }} title="Записка следующей смене" />
                    </Show>
                    <BarRevisionView rows={r.barRevision} shortage={r.barShortage} />
                    <Button tone="secondary" icon="chart" block onClick={() => setReportId(r.id)}>
                      Отчёт смены
                    </Button>
                    <Show when={canConfirm(r)}>
                      <Button tone="success" icon="check" block onClick={() => setConfirmId(r.id)}>
                        Проверить и подтвердить
                      </Button>
                    </Show>
                  </div>
                </div>
              )}
              columns={[
                {
                  key: 'id',
                  title: 'Смена',
                  render: (r) => (
                    <span class="flex flex-col [&_small]:whitespace-nowrap [&_small]:text-[12.5px] [&_small]:text-muted-foreground">
                      <b>#{r.id}</b>
                      <small>{formatDateTime(r.closedAt)}</small>
                    </span>
                  ),
                },
                { key: 'by', title: 'Кассир', render: (r) => r.closedBy ?? '—' },
                { key: 'rev', title: 'Выручка', align: 'right', render: (r) => <span class="whitespace-nowrap tabular-nums">{formatUZS(r.revenue ?? r.cashExpected + r.cardExpected)}</span> },
                { key: 'd', title: 'Касса', align: 'right', render: (r) => <Diff value={r.discrepancy} /> },
                { key: 's', title: 'Статус', align: 'right', render: (r) => statusBadge(r) },
              ]}
            />
          </Show>
        </Show>
      </Show>
    </>
  );

  return (
    // Деньги смены — у того, кто её ведёт или смотрит отчёты; мастеру и официанту страница смены не нужна
    <Show
      when={canAny('shift.open', 'shift.close', 'shift.confirm', 'reports.view')}
      fallback={<EmptyState icon="shift" title="Смену ведёт кассир" text="Открыть и сдать смену может кассир или администратор." />}
    >
      <div>
        <Toolbar updatedAt={cur.updatedAt()} onRefresh={reloadAll}>
          <Show when={s() && withExpenses() && can('expenses.manage')}>
            <Button tone="secondary" size="sm" icon="plus" onClick={() => setSheet('expense')}>
              Расход
            </Button>
          </Show>
          <Show when={s() && canAny('shift.close', 'shift.confirm')}>
            <Button tone="secondary" size="sm" icon="cash" onClick={() => setSheet('cash')}>
              Инкассация
            </Button>
          </Show>
        </Toolbar>
        <Show when={cur.error()}>
          <ErrorState message={cur.error()} onRetry={cur.refresh} />
        </Show>

        <Show when={cur.data() || !cur.loading()} fallback={<Skeleton card lines={6} />}>
          <Show
            when={s()}
            fallback={
              <div class={desktop() && past().length > 0 ? 'grid grid-cols-[300px_minmax(0,1fr)] items-start gap-4' : ''}>
                <Card class="lg:sticky lg:top-[calc(var(--header-h,64px)+12px)]">
                  <EmptyState
                    icon="shift"
                    title="Смена закрыта"
                    text={
                      can('shift.open')
                        ? openHint()
                        : desktop()
                          ? 'Смену открывает кассир. Сданная смена появится в списке справа — откройте строку, проверьте кассу и примите её.'
                          : 'Смену открывает кассир. Когда он сдаст смену, она появится в истории ниже — проверьте и примите её.'
                    }
                    action={
                      can('shift.open') ? (
                        <Button tone="success" icon="play" onClick={() => setSheet('open')}>
                          Открыть смену
                        </Button>
                      ) : undefined
                    }
                  />
                </Card>
                <Show when={desktop() && past().length > 0}>
                  <div class="[&>.section-title:first-child]:mt-0">{pastShifts()}</div>
                </Show>
              </div>
            }
          >
            {(sh) => (
              <div class="flex flex-col gap-2.5">
                {/* Кто и с какого времени ведёт смену — одной строкой, без отдельной карточки */}
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-muted-foreground">
                  <b class="text-foreground">Смена #{sh().id}</b>
                  <Badge tone="success">открыта</Badge>
                  <span>
                    с {formatTime(sh().openedAt)} · {sh().openedBy ?? '—'}
                    {mods()
                      .map((x) => x.sh.header?.(sh(), x.on) ?? '')
                      .join('')}
                  </span>
                </div>

                <Show when={handover.data()?.note}>{(n) => <HandoverNote note={n()} />}</Show>
                <Show when={(handover.data()?.checklistOpen.length ?? 0) > 0}>
                  <div class="text-muted-foreground flex items-center gap-1.5 text-[13px]">
                    <Icon name="check" size={16} />
                    Чек-лист открытия: отмечено {sh().checklist.open.length} из {handover.data()!.checklistOpen.length}
                  </div>
                </Show>

                <div class="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4">
                  <div class={kpi('in')}>
                    <span class={kpiLabel}>
                      <Icon name="chart" size={16} />
                      Выручка
                    </span>
                    <span class={kpiValue}>{formatUZS(sh().revenue)}</span>
                    <span class={cn(kpiSub, 'truncate')} title={revenueText(sh())}>
                      {revenueText(sh())}
                    </span>
                  </div>
                  <div class={kpi()}>
                    <span class={kpiLabel}>
                      <Icon name="cash" size={16} />В кассе (ожид.)
                    </span>
                    <span class={kpiValue}>{formatUZS(sh().expectedCash)}</span>
                  </div>
                  <div class={kpi('card')}>
                    <span class={kpiLabel}>
                      <Icon name="card" size={16} />
                      Карта
                    </span>
                    <span class={kpiValue}>{formatUZS(sh().card.totalIn)}</span>
                  </div>
                  <Show when={show('debts', sh().debtsIssued)}>
                    <div class={kpi('debt')}>
                      <span class={kpiLabel}>
                        <Icon name="debt" size={16} />
                        Выдано в долг
                      </span>
                      <span class={kpiValue}>{formatUZS(sh().debtsIssued)}</span>
                    </div>
                  </Show>
                </div>

                <div class="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
                  <CashBlock s={sh()} />

                  <Card class="border-l-[3px] border-l-money-card">
                    <CardTitle>
                      <Icon name="card" size={20} /> Карта / терминал
                    </CardTitle>
                    <div class={lineStack}>
                      <For each={cash().visible(sh().card)}>
                        {(l) => (
                          <div {...lineRow('sub')}>
                            <span class={lineLabel}>{l.shiftLabel ?? l.label}</span>
                            <span class={lineValue}>{formatUZS(cash().value(sh().card, l))}</span>
                          </div>
                        )}
                      </For>
                      <Show when={show('debts', sh().card.debtRepayments)}>
                        <div {...lineRow('sub')}>
                          <span class={lineLabel}>Погашения долгов</span>
                          <span class={lineValue}>{formatUZS(sh().card.debtRepayments)}</span>
                        </div>
                      </Show>
                      <Show when={show('expenses', sh().card.expenses)}>
                        <div {...lineRow('sub')}>
                          <span class={lineLabel}>Расходы картой</span>
                          <span class={lineValue}>
                            <Money value={-sh().card.expenses} tone="out" />
                          </span>
                        </div>
                      </Show>
                      <div {...lineRow('total')}>
                        <span class={lineLabel}>Баланс по карте</span>
                        <span class={lineValue}>{formatUZS(sh().card.net)}</span>
                      </div>
                    </div>
                  </Card>
                </div>

                <div class="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
                  <Show when={(expenses.data()?.rows ?? []).length > 0}>
                    <Card>
                      <CardTitle>
                        <Icon name="wallet" size={20} /> Расходы смены
                      </CardTitle>
                      <div class={lineStack}>
                        <For each={expenses.data()?.rows ?? []}>
                          {(e) => (
                            <div {...lineRow()}>
                              <span class={lineLabel}>
                                <span>
                                  {e.comment || EXPENSE_LABELS[e.category]}
                                  <small style={{ display: 'block' }}>
                                    {EXPENSE_LABELS[e.category]} · {e.paymentMethod === 'cash' ? 'наличные' : 'карта'} · {formatTime(e.createdAt)}
                                  </small>
                                </span>
                              </span>
                              <span class={lineValue}>
                                <Money value={-e.amount} tone="out" />
                              </span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Card>
                  </Show>

                  <Show when={sh().movements.length > 0}>
                    <Card>
                      <CardTitle>
                        <Icon name="cash" size={20} /> Инкассация и внесения
                      </CardTitle>
                      <div class={lineStack}>
                        <For each={sh().movements}>
                          {(m) => (
                            <div {...lineRow()}>
                              <span class={lineLabel}>
                                <span>
                                  {m.kind === 'withdrawal' ? 'Изъятие' : 'Внесение'}
                                  {m.comment ? ` · ${m.comment}` : ''}
                                  <small style={{ display: 'block' }}>
                                    {formatTime(m.createdAt)} · {m.user}
                                  </small>
                                </span>
                              </span>
                              <span class={lineValue}>
                                <Money value={m.kind === 'withdrawal' ? -m.amount : m.amount} tone="auto" signed />
                              </span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Card>
                  </Show>
                </div>

                <ShiftModuleReports s={sh()} />

                <Show when={can('shift.close')}>
                  <Button tone="danger" icon="stop" block size="lg" onClick={() => setSheet('close')}>
                    Закрыть смену
                  </Button>
                </Show>
              </div>
            )}
          </Show>
        </Show>

        <Show when={(manager() || past().length > 0) && !(desktop() && !s() && past().length > 0)}>{pastShifts()}</Show>
        <Show when={reportId()} keyed>
          {(id) => <ShiftReportSheet id={id} onClose={() => setReportId(null)} />}
        </Show>
        <Show when={sheet() === 'open'}>
          <OpenShiftSheet onClose={() => setSheet(null)} onDone={done} />
        </Show>
        <Show when={sheet() === 'close' && s()}>{(sh) => <CloseShiftSheet s={sh()} onClose={() => setSheet(null)} onDone={done} />}</Show>
        <Show when={sheet() === 'expense'}>
          <ExpenseSheet onClose={() => setSheet(null)} onDone={done} />
        </Show>
        <Show when={sheet() === 'cash'}>
          <CashMoveSheet onClose={() => setSheet(null)} onDone={done} />
        </Show>
        <Show when={confirmRow()}>
          {(row) => (
            <ConfirmShiftSheet
              row={row()}
              onClose={() => setConfirmId(null)}
              onDone={() => {
                setConfirmId(null);
                void refreshSummary();
              }}
            />
          )}
        </Show>
      </div>
    </Show>
  );
}
