import { Fragment, type ReactNode } from 'react';
import { EXPENSE_LABELS, formatDate, formatDateTime, formatUZS, kgText } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Sparkline } from '../../pult';
import { Badge, EmptyState, Money, cardItem, cardList, itemMain, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, kpi, kpiLabel, kpiValue, kpiSub } from '../../../shared/ui';
import type { ExpenseCategory, ModuleKey } from '../../../shared/types';
import { screens, type ReportLine, type ReportScreen } from '../../../shared/screens';
import { ScreenPart } from '../../../shared/ScreenPart';
import { useAuth } from '../../../shared/auth';
import { useCashLines } from '../../shift/shift.lines';
import type { Report } from '../reports.types';
import RevenueChart, { HourHeat } from './RevenueChart';
import { useTerms } from '../../../shared/industry';
import { cn } from '@/lib/utils';
import { KpiCard, pctChange } from './KpiCard';
import PeriodCompare from './PeriodCompare';
import { ExpenseDonut, XLine, metric, metricLabel, metricValue, trend, type ReportModules } from './parts';
import { Card, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';

/** Строки отчёта: с раскрытием до операций или просто сумма */
function Lines({ lines, query }: { lines: ReportLine[]; query: string }) {
  return (
    <>
      {lines.map((l) =>
        l.details ? (
          <XLine key={l.key} icon={l.icon} label={l.label} value={l.value} tone={l.tone} query={query} details={l.details} sub={l.sub} />
        ) : (
          <div {...lineRow(l.sub ? 'sub' : undefined)} key={l.key}>
            <span className={lineLabel}>{l.icon && <Icon name={l.icon} size={16} />} {l.label}</span>
            <span className={lineValue}><Money value={l.value} tone={l.tone} /></span>
          </div>
        ),
      )}
    </>
  );
}

/** Части отчёта модулей: описание и включён ли модуль */
export function useReportScreens(): Array<{ rep: ReportScreen; on: boolean }> {
  const { hasModule } = useAuth();
  return screens().flatMap((s) => (s.report ? [{ rep: s.report, on: hasModule(s.module as ModuleKey) }] : []));
}

/** Узлы ядра и модулей по порядку */
const byOrder = (items: Array<{ order: number; node: ReactNode }>) =>
  items
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => a.order - b.order)
    .map((x) => <Fragment key={`${x.order}.${x.i}`}>{x.node}</Fragment>);

/** Лента отчёта: широкие карточки (направления 10, по дням 40, по часам 50) — во всю ширину, остальные на компьютере — двумя колонками */
const WIDE = new Set([10, 40, 50]);
const mainLayout = (items: Array<{ order: number; node: ReactNode }>) => (
  <>
    {byOrder(items.filter((x) => WIDE.has(x.order)))}
    <div className="flex flex-col gap-2.5 [&>[data-slot=card]]:m-0 min-[1200px]:block min-[1200px]:columns-2 min-[1200px]:gap-x-2.5 min-[1200px]:[&>[data-slot=card]]:mb-2.5 min-[1200px]:[&>[data-slot=card]]:break-inside-avoid">
      {byOrder(items.filter((x) => !WIDE.has(x.order)))}
    </div>
  </>
);

export function ReportBody({ r, m, query, prevWord }: { r: Report; m: ReportModules; query: string; prevWord: string }) {
  const t = useTerms();
  const mods = useReportScreens();
  const cashLines = useCashLines();
  const lines = (pick: (rep: ReportScreen) => ReportScreen['directions']) =>
    mods.flatMap(({ rep, on }) => {
      const x = pick(rep);
      return x ? [{ order: x.order, lines: x.lines(r, on) }] : [];
    });
  const parts = (slot: 'side' | 'main') =>
    mods.flatMap(({ rep, on }) =>
      (rep.parts ?? [])
        .filter((p) => p.slot === slot && (p.when ? p.when(r, on) : on))
        .map((p, i) => ({ order: p.order, node: <ScreenPart key={`${slot}-${p.order}-${i}`} load={p.load} props={{ r, query }} /> })),
    );
  const badge = mods.map(({ rep, on }) => (on ? rep.badge?.(r) : null)).find(Boolean);
  const cashCard = (ch: Report['cash'], tone?: 'card') =>
    cashLines.visible(ch).map((l) =>
      l.source ? (
        <XLine key={l.channel} label={l.label} value={cashLines.value(ch, l)} tone={tone} query={query} details={`kind=payments&method=${tone ?? 'cash'}&source=${l.source}`} sub />
      ) : (
        <div {...lineRow('sub')} key={l.channel}><span className={lineLabel}>{l.label}</span><span className={lineValue}>{formatUZS(cashLines.value(ch, l))}</span></div>
      ),
    );
  return (
        <div className="flex flex-col gap-2.5 mt-3">
          <div className="text-muted-foreground" style={{ fontSize: 13 }}>
            {r.shiftId
              ? `${r.label} · с ${formatDateTime(r.from)}`
              : formatDate(r.from) === formatDate(new Date(new Date(r.to).getTime() - 1))
                ? formatDate(r.from)
                : `${formatDate(r.from)} — ${formatDate(new Date(new Date(r.to).getTime() - 1))}`}
          </div>
          {!m.sales && m.debts && (
            <div className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4">
              <div className={kpi('debt')}><span className={kpiLabel}><Icon name="debt" size={16} />Новые долги</span><span className={kpiValue}>{formatUZS(r.debts.issued)}</span></div>
              <div className={kpi('in')}><span className={kpiLabel}><Icon name="check" size={16} />Погашено</span><span className={kpiValue}>{formatUZS(r.debts.repaid)}</span><span className={kpiSub}>наличными {formatUZS(r.debts.repaidCash)} · картой {formatUZS(r.debts.repaidCard)}</span></div>
              <div className={kpi()}><span className={kpiLabel}><Icon name="shield" size={16} />Ждёт утверждения</span><span className={kpiValue}>{formatUZS(r.debts.repaidPending + r.debts.repaidDisputed)}</span></div>
              <div className={kpi('out')}><span className={kpiLabel}><Icon name="alert" size={16} />Непогашено всего</span><span className={kpiValue}>{formatUZS(r.debts.outstandingTotal)}</span><span className={kpiSub}>{r.debts.outstandingCustomers} клиентов</span></div>
            </div>
          )}
          {m.sales && (
            <div className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-3">
              <KpiCard
                icon="chart"
                label="Выручка"
                tone="in"
                value={formatUZS(r.kpi.revenue)}
                pct={r.compare?.revenueDeltaPct ?? null}
                footnote={<span className="block pr-24 max-[1024px]:pr-0">{r.compare ? `${prevWord}: ${formatUZS(r.compare.revenue)}` : 'общая выручка'}</span>}
              >
                <Sparkline values={trend(r)} />
              </KpiCard>
              <KpiCard
                icon="check"
                label="Чистая прибыль"
                tone={r.kpi.netProfit >= 0 ? 'in' : 'out'}
                value={formatUZS(r.kpi.netProfit)}
                pct={r.compare ? pctChange(r.kpi.netProfit, r.compare.netProfit) : null}
                footnote={`рентабельность ${r.kpi.profitabilityPct}%${r.compare ? ` · ${prevWord}: ${formatUZS(r.compare.netProfit)}` : ''}`}
              />
              <KpiCard
                icon="receipt"
                label="Чеков"
                value={(r.kpi.checksCount ?? r.kpi.sessionsCount).toLocaleString('ru-RU')}
                pct={r.compare?.checks !== undefined ? pctChange(r.kpi.checksCount ?? 0, r.compare.checks) : null}
                footnote={r.compare?.checks !== undefined ? `${prevWord}: ${r.compare.checks}` : 'сессии, визиты и продажи'}
              />
              <KpiCard
                icon="tag"
                label="Средний чек"
                value={formatUZS(r.kpi.avgCheck)}
                pct={r.compare?.avgCheck ? pctChange(r.kpi.avgCheck, r.compare.avgCheck) : null}
                footnote={r.compare?.avgCheck ? `${prevWord}: ${formatUZS(r.compare.avgCheck)}` : 'выручка на один чек'}
              />
              <KpiCard
                icon="cash"
                label="Чистые наличные"
                tone="in"
                value={formatUZS(r.kpi.cashNet)}
                pct={r.compare?.cashNet !== undefined ? pctChange(r.kpi.cashNet, r.compare.cashNet) : null}
                footnote="приход наличными − расходы наличными"
              />
              <KpiCard
                icon="card"
                label="Баланс по карте"
                tone="card"
                value={formatUZS(r.kpi.cardNet)}
                pct={r.compare?.cardNet !== undefined ? pctChange(r.kpi.cardNet, r.compare.cardNet) : null}
                footnote="приход картой − расходы картой"
              />
            </div>
          )}
          {/* Сравнивать не с чем (прошлые периоды пустые) — графика нет */}
          {m.sales && r.history && r.history.length > 1 && r.history.slice(0, -1).some((h) => h.revenue !== 0) && <PeriodCompare key={`${r.from}-${r.history.length}`} history={r.history} />}

          {(r.kpi.checksCount ?? 0) === 0 && r.directions.barRevenue === 0 && r.cash.totalIn === 0 && r.card.totalIn === 0 && r.debts.issued === 0 ? (
            <Card>
              <EmptyState icon="chart" title="За период операций нет" text="Выберите другой период." />
            </Card>
          ) : null}

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          {m.sales && <Card className="border-l-[3px] border-l-money-in">
            <CardTitle><Icon name="cash" size={20} /> Наличные: движение по кассе <Badge tone="success">касса</Badge></CardTitle>
            <div className={lineStack}>
              {cashCard(r.cash)}
              {(m.debts || r.cash.debtRepayments !== 0) && <XLine label="Погашённые долги" value={r.cash.debtRepayments} query={query} details="kind=payments&method=cash&source=debt" sub />}
              {r.cash.refunds !== 0 && <XLine label="Возвраты клиентам" value={r.cash.refunds} tone="out" query={query} details="kind=payments&method=cash&source=refund" sub />}
              <div {...lineRow('boxed')}><span className={lineLabel}><b>Итого наличных приход</b></span><span className={lineValue}><Money value={r.cash.totalIn} tone="in" /></span></div>
              {m.exp && <XLine label="Наличные расходы" value={-r.cash.expenses} tone="out" query={query} details="kind=expenses&method=cash" />}
              <div {...lineRow('total')}><span className={lineLabel}>Чистая касса</span><span className={lineValue}><Money value={r.cash.net} tone="in" /></span></div>
            </div>
          </Card>}

          {m.sales && <Card className="border-l-[3px] border-l-money-card">
            <CardTitle><Icon name="card" size={20} /> Карта / терминал <Badge tone="info">безнал</Badge></CardTitle>
            <div className={lineStack}>
              {cashCard(r.card, 'card')}
              {(m.debts || r.card.debtRepayments !== 0) && <XLine label="Погашённые долги" value={r.card.debtRepayments} tone="card" query={query} details="kind=payments&method=card&source=debt" sub />}
              {r.card.refunds !== 0 && <XLine label="Возвраты на карту" value={r.card.refunds} tone="out" query={query} details="kind=payments&method=card&source=refund" sub />}
              <div {...lineRow('boxed')}><span className={lineLabel}><b>Итого по карте</b></span><span className={lineValue}><Money value={r.card.totalIn} tone="card" /></span></div>
              {m.exp && <XLine label="Расходы картой" value={-r.card.expenses} tone="out" query={query} details="kind=expenses&method=card" />}
              <div {...lineRow('total')}><span className={lineLabel}>Баланс по карте</span><span className={lineValue}><Money value={r.card.net} tone="card" /></span></div>
            </div>
          </Card>}
          </div>

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          {byOrder([
            ...parts('side'),
            { order: 20, node: m.debts && <Card key="debts" className="border-l-[3px] border-l-money-debt">
            <CardTitle><Icon name="debt" size={20} /> Долги и погашения <Badge tone="warning">долги</Badge></CardTitle>
            <div className={lineStack}>
              <XLine label="Новые долги" value={r.debts.issued} tone="debt" query={query} details="kind=debts" />
              {byOrder([
                ...lines((rep) => rep.debts).map((x) => ({ order: x.order, node: <Lines key={`d${x.order}`} lines={x.lines} query={query} /> })),
                { order: 20, node: m.bar && <XLine key="bar" label={`из: ${t.sales.toLowerCase()}`} value={r.debts.issuedFromBar} tone="debt" query={query} details="kind=debts&source=sale" sub /> },
                { order: 30, node: m.sales && r.debts.issuedManual > 0 && <XLine key="manual" label="вручную" value={r.debts.issuedManual} tone="debt" query={query} details="kind=debts&source=manual" sub /> },
              ])}
              <XLine label="Погашено старых" value={r.debts.repaid} tone="in" query={query} details="kind=payments&source=debt" />
              <div {...lineRow('sub')}><span className={lineLabel}>наличными</span><span className={lineValue}><Money value={r.debts.repaidCash} /></span></div>
              <div {...lineRow('sub')}><span className={lineLabel}>картой</span><span className={lineValue}><Money value={r.debts.repaidCard} tone="card" /></span></div>
              {r.debts.repaidPending > 0 && <div {...lineRow('sub')}><span className={lineLabel}>ждёт утверждения владельцем</span><span className={lineValue}><Money value={r.debts.repaidPending} tone="debt" /></span></div>}
              {r.debts.repaidDisputed > 0 && <div {...lineRow('sub')}><span className={lineLabel}>«не сходится»</span><span className={lineValue}><Money value={r.debts.repaidDisputed} tone="out" /></span></div>}
              {r.debts.writtenOff > 0 && <div {...lineRow()}><span className={lineLabel}>Списано</span><span className={lineValue}><Money value={-r.debts.writtenOff} tone="out" /></span></div>}
            </div>
            <Alert variant="warning" className="mt-3">
              <Icon name="alert" size={20} />
              <span>
                Всего непогашено по системе: <b className="text-money-debt print:text-black">{formatUZS(r.debts.outstandingTotal)}</b> ({r.debts.outstandingCustomers} клиентов)
              </span>
            </Alert>
          </Card> },
          ])}
          </div>

          {mainLayout([
            ...parts('main'),
            { order: 10, node: m.sales && <Card>
            <CardTitle><Icon name="grid" size={20} /> Выручка по направлениям {badge && <Badge>{badge}</Badge>}</CardTitle>
            <div className={lineStack}>
              {byOrder([
                ...lines((rep) => rep.directions).map((x) => ({ order: x.order, node: <Lines key={`l${x.order}`} lines={x.lines} query={query} /> })),
                {
                  order: 25,
                  node: (r.cash.prepaid ?? 0) + (r.card.prepaid ?? 0) > 0 && (
                    <div {...lineRow('sub')} key="prepaid">
                      <span className={lineLabel}>Предоплата, принятая в этом периоде</span>
                      <span className={lineValue}><Money value={(r.cash.prepaid ?? 0) + (r.card.prepaid ?? 0)} tone="in" /></span>
                    </div>
                  ),
                },
              ])}
              {m.bar && (
                <>
                  <XLine icon="cup" label={`${t.sales} — ${r.directions.barSalesCount} чеков`} value={r.directions.barRevenue} query={query} details="kind=bar" />
                  {(r.directions.returns ?? 0) > 0 && (
                    <div {...lineRow('sub')}>
                      <span className={lineLabel}>в том числе возвраты покупателей — {r.directions.returnsCount ?? 0}</span>
                      <span className={lineValue}><Money value={-(r.directions.returns ?? 0)} tone="out" /></span>
                    </div>
                  )}
                  <div {...lineRow('sub')}><span className={lineLabel}>Себестоимость (COGS)</span><span className={lineValue}><Money value={-r.directions.cogs} tone="out" /></span></div>
                  <div {...lineRow('sub')}><span className={lineLabel}>Чистая маржа</span><span className={lineValue}><Money value={r.directions.barMargin} tone="in" /></span></div>
                </>
              )}
              <XLine icon="tag" label="Скидки" value={-r.directions.discounts} tone="out" query={query} details="kind=discounts" />
              {m.exp && <XLine icon="wallet" label="Расходы" value={-r.directions.expenses} tone="out" query={query} details="kind=expenses" />}
              {m.exp && r.expensesByCategory.map((e) => (
                <XLine key={e.category} label={EXPENSE_LABELS[e.category as ExpenseCategory] ?? e.category} value={-e.total} tone="out" query={query} details={`kind=expenses&category=${e.category}`} sub />
              ))}
              <div {...lineRow('total')}><span className={lineLabel}>Чистая прибыль</span><span className={lineValue}><Money value={r.directions.netProfit} tone={r.directions.netProfit >= 0 ? 'in' : 'out'} /></span></div>
            </div>
          </Card> },

            { order: 20, node: m.exp && r.expensesByCategory.length > 0 && (
            <Card>
              <CardTitle><Icon name="wallet" size={20} /> Куда ушли деньги</CardTitle>
              <ExpenseDonut rows={r.expensesByCategory} />
            </Card>
          ) },

            { order: 30, node: m.sales && <Card>
            <CardTitle><Icon name="timer" size={20} /> Метрики</CardTitle>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
              {mods.flatMap(({ rep, on }) => (on && rep.metrics ? rep.metrics(r) : [])).map((x) => (
                <div className={metric} key={x.label}><div className={metricLabel}>{x.label}</div><div className={metricValue}>{x.value}</div></div>
              ))}
              {m.bar && <div className={metric}><div className={metricLabel}>Маржа {t.sales === 'Бар' ? 'бара' : 'продаж'}</div><div className={metricValue}>{r.kpi.barMarginPct}%</div></div>}
            </div>
          </Card> },

            { order: 40, node: m.sales && r.days.length > 1 && (
            <Card>
              <CardTitle><Icon name="chart" size={20} /> Выручка по дням</CardTitle>
              <RevenueChart days={r.days} />
            </Card>
          ) },

            { order: 50, node: m.sales && <Card>
            <CardTitle><Icon name="clock" size={20} /> Загрузка по часам</CardTitle>
            <HourHeat hours={r.byHour} />
            <div className="text-muted-foreground mt-3" style={{ fontSize: 12 }}>Чем ярче час — тем больше выручки (по времени закрытия).</div>
          </Card> },

            { order: 70, node: m.sales && r.byEmployee.length > 0 && (
            <Card>
              <CardTitle><Icon name="users" size={20} /> По сотрудникам</CardTitle>
              <div className={cardList}>
                {r.byEmployee.map((e) => (
                  <div {...cardItem()} key={e.userId} style={{ background: 'var(--surface-2)' }}>
                    <div className={itemMain}>
                      <div className={itemTitle}>{e.name}</div>
                      <div className={itemSub}>{mods.map(({ rep, on }) => (on && rep.employeeSub ? rep.employeeSub(e) : '')).join('')}{e.sales} {t.sales === 'Бар' ? 'чеков бара' : 'чеков'} · ср. чек {formatUZS(e.avgCheck)}</div>
                      {(e.discounts > 0 || e.shortage !== 0) && (
                        <div className={itemSub}>
                          {e.discounts > 0 && <>скидки {formatUZS(e.discounts)} </>}
                          {e.shortage < 0 && <span className="text-money-out print:text-black">· недостача {formatUZS(-e.shortage)}</span>}
                          {e.shortage > 0 && <span className="text-money-debt print:text-black">· излишек {formatUZS(e.shortage)}</span>}
                        </div>
                      )}
                    </div>
                    <b className="tabular-nums">{formatUZS(e.revenue)}</b>
                  </div>
                ))}
              </div>
            </Card>
          ) },

            { order: 90, node: m.bar && r.topProducts.length > 0 && (
            <Card>
              <CardTitle><Icon name="cup" size={20} /> Топ товаров</CardTitle>
              <div className={lineStack}>
                {r.topProducts.map((p) => (
                  <div {...lineRow()} key={p.name}>
                    <span className={lineLabel}><span>{p.name}<small style={{ display: 'block' }}>{p.qtyUnit === 1000 ? `${kgText(p.qty)} кг` : `${p.qty} шт`} · маржа {formatUZS(p.revenue - p.cogs)}</small></span></span>
                    <span className={lineValue}>{formatUZS(p.revenue)}</span>
                  </div>
                ))}
              </div>
            </Card>
          ) },

            { order: 100, node: m.sales && r.discountReasons.length > 0 && (
            <Card>
              <CardTitle><Icon name="tag" size={20} /> Причины скидок</CardTitle>
              <div className={lineStack}>
                {r.discountReasons.map((d) => (
                  <div {...lineRow()} key={d.reason}>
                    <span className={lineLabel}>{d.reason} <small>× {d.count}</small></span>
                    <span className={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(d.total)}</span>
                  </div>
                ))}
              </div>
            </Card>
          ) },
          ])}
        </div>
  );
}
