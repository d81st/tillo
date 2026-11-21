import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { useMediaQuery, usePolling } from '../../shared/hooks';
import { EXPENSE_LABELS, formatDateTime, formatDuration, formatTime, formatUZS } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Money, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, kvGrid, sectionTitle, kpi, kpiLabel, kpiValue, kpiSub } from '../../shared/ui';
import type { Expense } from '../expenses';
import type { Handover, ShiftListRow, ShiftSummary } from './shift.types';
import OpenShiftSheet from './components/OpenShiftSheet';
import DataTable from '../../shared/DataTable';
import { HandoverNote } from './components/ShiftHandover';
import { expensesApi, ExpenseSheet } from '../expenses';
import { useTerms } from '../../shared/industry';
import { Card, CardTitle } from '@/components/ui/card';
import { BarRevisionView, CashBlock, CashMoveSheet, CloseShiftSheet, ConfirmShiftSheet, Diff, ShiftReport, ShiftReportSheet, useModuleLine } from './components/sheets';
import * as shiftApi from './shift.api';

export default function ShiftPage() {
  const { can, canAny, user, hasModule } = useAuth();
  const show = useModuleLine();
  const t = useTerms();
  const timed = hasModule('stations');
  const withExpenses = hasModule('expenses');
  const { refresh: refreshSummary } = useSummary();
  const cur = usePolling(() => shiftApi.getCurrentShift<{ shift: ShiftSummary | null }>(), 15000);
  const s = cur.data?.shift ?? null;
  // Модуль «Расходы» выключен — расходы смены не запрашиваем (сервер ответил бы «модуль выключен»)
  const expenses = usePolling(
    () => (s && withExpenses && canAny('expenses.manage', 'reports.view') ? expensesApi.listShiftExpenses<{ rows: Expense[] }>(s.id) : Promise.resolve({ rows: [] as Expense[] })),
    0,
    [s?.id, withExpenses, canAny('expenses.manage', 'reports.view')],
  );
  // Владелец/админ видят все смены; кассир и оператор — свои (только просмотр)
  const history = usePolling(() => shiftApi.listShifts<ShiftListRow[]>(), 0);
  const manager = canAny('reports.view', 'shift.confirm');
  const [reportId, setReportId] = useState<number | null>(null);
  // Записка прошлой смены и чек-листы клуба — видны всю смену, пока она открыта
  const handover = usePolling(() => (s ? shiftApi.getHandover<Handover>() : Promise.resolve(null)), 0, [s?.id]);
  const [sheet, setSheet] = useState<'open' | 'close' | 'expense' | 'cash' | null>(null);
  const [confirmRow, setConfirmRow] = useState<ShiftListRow | null>(null);

  const reloadAll = async () => {
    await Promise.all([cur.refresh(), expenses.refresh(), history.refresh(), refreshSummary()]);
  };
  usePageRefresh(reloadAll);
  const done = () => {
    setSheet(null);
    reloadAll();
  };
  const desktop = useMediaQuery('(min-width: 1024px)');
  const past = (history.data ?? []).filter((r) => r.status !== 'open');
  // Принятая смена окончательна; свою смену принимает другой человек
  const canConfirm = (r: ShiftListRow) => can('shift.confirm') && r.status !== 'confirmed' && r.openedById !== user?.id && r.closedById !== user?.id;
  const statusBadge = (r: ShiftListRow) => (r.status === 'confirmed' ? <Badge tone="success">подтверждена</Badge> : <Badge tone="warning">ждёт подтверждения</Badge>);

  const pastShifts = (
    <>
      <div className={sectionTitle}><Icon name="history" size={20} /> {manager ? 'Прошлые смены' : 'Мои прошлые смены'}</div>
      {history.loading && !history.data ? (
        <Skeleton lines={3} />
      ) : past.length === 0 ? (
        <EmptyState icon="history" title="Сданных смен пока нет" />
      ) : desktop ? (
        <DataTable
          rows={past}
          rowKey={(r) => r.id}
          caption="Прошлые смены"
          expand={(r) => (
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,300px)] items-start gap-4">
              <dl className={kvGrid}>
                <dt>Открыта</dt><dd>{formatDateTime(r.openedAt)} · {r.openedBy ?? '—'}</dd>
                <dt>Закрыта</dt><dd>{formatDateTime(r.closedAt)} · {r.closedBy ?? '—'}</dd>
                <dt>Наличных по программе</dt><dd>{formatUZS(r.cashExpected)}</dd>
                <dt>Наличных по факту</dt><dd>{r.cashActual === null ? '—' : formatUZS(r.cashActual)}</dd>
                <dt>Карта</dt><dd>{formatUZS(r.cardExpected)}</dd>
                <dt>Сессий</dt><dd>{r.sessionsCount} · {formatDuration(r.totalMinutes)}</dd>
                {r.confirmedBy && (<><dt>Подтвердил</dt><dd>{r.confirmedBy} · {formatDateTime(r.confirmedAt)}</dd></>)}
                {r.note && (<><dt>Комментарий</dt><dd>{r.note}</dd></>)}
                {r.checklist.open.length + r.checklist.close.length > 0 && (<><dt>Чек-лист</dt><dd>открытие {r.checklist.open.length} · закрытие {r.checklist.close.length} отмечено</dd></>)}
              </dl>
              <div className="flex flex-col gap-2.5">
                {r.handoverNote && <HandoverNote note={{ shiftId: r.id, text: r.handoverNote, by: r.closedBy, closedAt: r.closedAt ?? '' }} title="Записка следующей смене" />}
                <BarRevisionView rows={r.barRevision} shortage={r.barShortage} />
                <Button tone="secondary" icon="chart" block onClick={() => setReportId(r.id)}>
                  Отчёт смены
                </Button>
                {canConfirm(r) && (
                  <Button tone="success" icon="check" block onClick={() => setConfirmRow(r)}>
                    Проверить и подтвердить
                  </Button>
                )}
              </div>
            </div>
          )}
          columns={[
            {
              key: 'id',
              title: 'Смена',
              render: (r) => (
                <span className="flex flex-col [&_small]:whitespace-nowrap [&_small]:text-[12.5px] [&_small]:text-muted-foreground">
                  <b>#{r.id}</b>
                  <small>{formatDateTime(r.closedAt)}</small>
                </span>
              ),
            },
            { key: 'by', title: 'Кассир', render: (r) => r.closedBy ?? '—' },
            { key: 'rev', title: 'Выручка', align: 'right', render: (r) => <span className="whitespace-nowrap tabular-nums">{formatUZS(r.revenue ?? r.cashExpected + r.cardExpected)}</span> },
            { key: 'd', title: 'Касса', align: 'right', render: (r) => <Diff value={r.discrepancy} /> },
            { key: 's', title: 'Статус', align: 'right', render: (r) => statusBadge(r) },
          ]}
        />
      ) : (
        <div className={cardList}>
          {past.map((r) => (
            <button key={r.id} type="button" {...cardItem({ button: true })} onClick={() => (canConfirm(r) ? setConfirmRow(r) : setReportId(r.id))}>
              <div className={itemMain}>
                <div className={itemTitle}>
                  Смена #{r.id} · {formatDateTime(r.closedAt)}
                </div>
                <div className={itemSub}>
                  {r.closedBy ?? '—'} · выручка {formatUZS(r.revenue ?? r.cashExpected + r.cardExpected)}{timed || r.sessionsCount ? ` · ${r.sessionsCount} сесс.` : ''}
                  {r.barShortage ? ` · товар: ${r.barShortage > 0 ? 'недостача' : 'излишек'} ${formatUZS(Math.abs(r.barShortage))}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <Diff value={r.discrepancy} />
                {statusBadge(r)}
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  );

  // Деньги смены — у того, кто её ведёт или смотрит отчёты; мастеру и официанту страница смены не нужна
  if (!canAny('shift.open', 'shift.close', 'shift.confirm', 'reports.view')) {
    return <EmptyState icon="shift" title="Смену ведёт кассир" text="Открыть и сдать смену может кассир или администратор." />;
  }

  return (
    <div>
      <Toolbar updatedAt={cur.updatedAt} onRefresh={reloadAll}>
        {s && withExpenses && can('expenses.manage') && (
          <Button tone="secondary" size="sm" icon="plus" onClick={() => setSheet('expense')}>
            Расход
          </Button>
        )}
        {s && canAny('shift.close', 'shift.confirm') && (
          <Button tone="secondary" size="sm" icon="cash" onClick={() => setSheet('cash')}>
            Инкассация
          </Button>
        )}
      </Toolbar>
      {cur.error && <ErrorState message={cur.error} onRetry={cur.refresh} />}

      {cur.loading && !cur.data ? (
        <Skeleton card lines={6} />
      ) : !s ? (
        <div className={desktop && past.length > 0 ? 'grid grid-cols-[300px_minmax(0,1fr)] items-start gap-4' : ''}>
        <Card className="lg:sticky lg:top-[calc(var(--header-h,64px)+12px)]">
          <EmptyState
            icon="shift"
            title="Смена закрыта"
            text={
              can('shift.open')
                ? timed ? 'Откройте смену, чтобы стартовать сессии и продавать. Касса начнёт считаться с этого момента.' : 'Откройте смену, чтобы принимать оплату. Касса начнёт считаться с этого момента.'
                : desktop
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
        {desktop && past.length > 0 && <div className="[&>.section-title:first-child]:mt-0">{pastShifts}</div>}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle style={{ marginBottom: 2 }}>
                  Смена #{s.id} <Badge tone="success">открыта</Badge>
                </CardTitle>
                <div className="text-muted-foreground" style={{ fontSize: 14 }}>
                  с {formatTime(s.openedAt)} · {s.openedBy ?? '—'}{timed ? ` · ${s.sessionsCount} сесс. · ${formatDuration(s.totalMinutes)}` : ''}
                </div>
              </div>
            </div>
          </Card>

          {handover.data?.note && <HandoverNote note={handover.data.note} />}
          {(handover.data?.checklistOpen.length ?? 0) > 0 && (
            <div className="text-muted-foreground flex items-center gap-1.5 text-[13px]">
              <Icon name="check" size={16} />
              Чек-лист открытия: отмечено {s.checklist.open.length} из {handover.data!.checklistOpen.length}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4">
            <div className={kpi('in')}><span className={kpiLabel}><Icon name="chart" size={16} />Выручка</span><span className={kpiValue}>{formatUZS(s.revenue)}</span><span className={kpiSub}>{s.roomsRevenue ? `номера ${formatUZS(s.roomsRevenue)} · ` : ''}{s.tournamentRevenue ? `турниры ${formatUZS(s.tournamentRevenue)} · ` : ''}{s.servicesRevenue ? `услуги ${formatUZS(s.servicesRevenue)} · ` : ''}{show('stations', s.timeRevenue) ? `время ${formatUZS(s.timeRevenue)} · ` : ''}{t.sales.toLowerCase()} {formatUZS(s.barRevenue)}</span></div>
            <div className={kpi()}><span className={kpiLabel}><Icon name="cash" size={16} />В кассе (ожид.)</span><span className={kpiValue}>{formatUZS(s.expectedCash)}</span></div>
            <div className={kpi('card')}><span className={kpiLabel}><Icon name="card" size={16} />Карта</span><span className={kpiValue}>{formatUZS(s.card.totalIn)}</span></div>
            {show('debts', s.debtsIssued) && <div className={kpi('debt')}><span className={kpiLabel}><Icon name="debt" size={16} />Выдано в долг</span><span className={kpiValue}>{formatUZS(s.debtsIssued)}</span></div>}
          </div>

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          <CashBlock s={s} />

          <Card className="border-l-[3px] border-l-money-card">
            <CardTitle><Icon name="card" size={20} /> Карта / терминал</CardTitle>
            <div className={lineStack}>
              {show('stations', s.card.sessions) && <div {...lineRow('sub')}><span className={lineLabel}>Сессии</span><span className={lineValue}>{formatUZS(s.card.sessions)}</span></div>}
              {show('salon', s.card.services ?? 0) && <div {...lineRow('sub')}><span className={lineLabel}>Салон</span><span className={lineValue}>{formatUZS(s.card.services ?? 0)}</span></div>}
              {show('bar', s.card.bar) && <div {...lineRow('sub')}><span className={lineLabel}>{t.sales}</span><span className={lineValue}>{formatUZS(s.card.bar)}</span></div>}
              {(s.card.rooms ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>Номера, доплата при выезде</span><span className={lineValue}>{formatUZS(s.card.rooms ?? 0)}</span></div>}
              {(s.card.prepaid ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>Предоплата (номера, абонементы)</span><span className={lineValue}>{formatUZS(s.card.prepaid ?? 0)}</span></div>}
              {(s.card.tournaments ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>Взносы за турниры</span><span className={lineValue}>{formatUZS(s.card.tournaments ?? 0)}</span></div>}
              {(s.card.tuition ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>Оплата обучения</span><span className={lineValue}>{formatUZS(s.card.tuition ?? 0)}</span></div>}
              {(s.card.tips ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>Чаевые официантам</span><span className={lineValue}>{formatUZS(s.card.tips ?? 0)}</span></div>}
              {show('debts', s.card.debtRepayments) && <div {...lineRow('sub')}><span className={lineLabel}>Погашения долгов</span><span className={lineValue}>{formatUZS(s.card.debtRepayments)}</span></div>}
              {show('expenses', s.card.expenses) && <div {...lineRow('sub')}><span className={lineLabel}>Расходы картой</span><span className={lineValue}><Money value={-s.card.expenses} tone="out" /></span></div>}
              <div {...lineRow('total')}><span className={lineLabel}>Баланс по карте</span><span className={lineValue}>{formatUZS(s.card.net)}</span></div>
            </div>
          </Card>
          </div>

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          {(expenses.data?.rows ?? []).length > 0 && (
            <Card>
              <CardTitle><Icon name="wallet" size={20} /> Расходы смены</CardTitle>
              <div className={lineStack}>
                {(expenses.data?.rows ?? []).map((e) => (
                  <div {...lineRow()} key={e.id}>
                    <span className={lineLabel}>
                      <span>
                        {e.comment || EXPENSE_LABELS[e.category]}
                        <small style={{ display: 'block' }}>{EXPENSE_LABELS[e.category]} · {e.paymentMethod === 'cash' ? 'наличные' : 'карта'} · {formatTime(e.createdAt)}</small>
                      </span>
                    </span>
                    <span className={lineValue}><Money value={-e.amount} tone="out" /></span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {s.movements.length > 0 && (
            <Card>
              <CardTitle><Icon name="cash" size={20} /> Инкассация и внесения</CardTitle>
              <div className={lineStack}>
                {s.movements.map((m) => (
                  <div {...lineRow()} key={m.id}>
                    <span className={lineLabel}><span>{m.kind === 'withdrawal' ? 'Изъятие' : 'Внесение'}{m.comment ? ` · ${m.comment}` : ''}<small style={{ display: 'block' }}>{formatTime(m.createdAt)} · {m.user}</small></span></span>
                    <span className={lineValue}><Money value={m.kind === 'withdrawal' ? -m.amount : m.amount} tone="auto" signed /></span>
                  </div>
                ))}
              </div>
            </Card>
          )}
          </div>

          <ShiftReport s={s} />

          {can('shift.close') && (
            <Button tone="danger" icon="stop" block size="lg" onClick={() => setSheet('close')}>
              Закрыть смену
            </Button>
          )}
        </div>
      )}

      {(manager || past.length > 0) && !(desktop && !s && past.length > 0) && pastShifts}
      {reportId !== null && <ShiftReportSheet id={reportId} onClose={() => setReportId(null)} />}
      {sheet === 'open' && <OpenShiftSheet onClose={() => setSheet(null)} onDone={done} />}
      {sheet === 'close' && s && <CloseShiftSheet s={s} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === 'expense' && <ExpenseSheet onClose={() => setSheet(null)} onDone={done} />}
      {sheet === 'cash' && <CashMoveSheet onClose={() => setSheet(null)} onDone={done} />}
      {confirmRow && (
        <ConfirmShiftSheet
          row={confirmRow}
          onClose={() => setConfirmRow(null)}
          onDone={() => {
            setConfirmRow(null);
            reloadAll();
          }}
        />
      )}
    </div>
  );
}
