import { EXPENSE_LABELS, formatDate, formatDateTime, formatDuration, formatUZS, kgText, plural, zoneLabel } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Sparkline } from '../../pult';
import { Badge, EmptyState, Money, cardItem, cardList, itemMain, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, barFill, barList, barRow, barTrack, kpi, kpiLabel, kpiValue, kpiSub } from '../../../shared/ui';
import type { ExpenseCategory } from '../../../shared/types';
import type { MasterEarning } from '../../../industries/salon';
import type { Report } from '../reports.types';
import RevenueChart, { HourHeat } from './RevenueChart';
import { useTerms } from '../../../shared/industry';
import { cn } from '@/lib/utils';
import { KpiCard, pctChange } from './KpiCard';
import PeriodCompare from './PeriodCompare';
import { ExpenseDonut, XLine, metric, metricLabel, metricValue, trend, type ReportModules } from './parts';
import { Card, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';

export function ReportBody({ r, m, query, prevWord, earnings }: { r: Report; m: ReportModules; query: string; prevWord: string; earnings: MasterEarning[] }) {
  const t = useTerms();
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
          {m.sales && r.history && r.history.length > 1 && <PeriodCompare key={`${r.from}-${r.history.length}`} history={r.history} />}

          {r.kpi.sessionsCount === 0 && r.directions.barRevenue === 0 && r.cash.totalIn === 0 && r.card.totalIn === 0 && r.debts.issued === 0 ? (
            <Card>
              <EmptyState icon="chart" title="За период операций нет" text="Выберите другой период." />
            </Card>
          ) : null}

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          {m.sales && <Card className="border-l-[3px] border-l-money-in">
            <CardTitle><Icon name="cash" size={20} /> Наличные: движение по кассе <Badge tone="success">касса</Badge></CardTitle>
            <div className={lineStack}>
              {m.st && <XLine label="Сессии (время и бар на столе)" value={r.cash.sessions} query={query} details="kind=payments&method=cash&source=session" sub />}
              {(r.cash.services ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>Салон</span><span className={lineValue}>{formatUZS(r.cash.services ?? 0)}</span></div>}
              {m.bar && <XLine label={t.salesLine} value={r.cash.bar} query={query} details="kind=payments&method=cash&source=sale" sub />}
              {(r.cash.rooms ?? 0) !== 0 && <XLine label="Номера, доплата при выезде" value={r.cash.rooms ?? 0} query={query} details="kind=payments&method=cash&source=stay" sub />}
              {(r.cash.prepaid ?? 0) !== 0 && <XLine label="Предоплата (номера, абонементы)" value={r.cash.prepaid ?? 0} query={query} details="kind=payments&method=cash&source=prepaid" sub />}
              {(r.cash.tournaments ?? 0) !== 0 && <XLine label="Взносы за турниры" value={r.cash.tournaments ?? 0} query={query} details="kind=payments&method=cash&source=tournament" sub />}
              {(r.cash.tuition ?? 0) !== 0 && <XLine label="Оплата обучения" value={r.cash.tuition ?? 0} query={query} details="kind=payments&method=cash&source=tuition" sub />}
              {(r.cash.tips ?? 0) !== 0 && <XLine label="Чаевые официантам (не выручка)" value={r.cash.tips ?? 0} query={query} details="kind=payments&method=cash&source=tip" sub />}
              {(r.cash.pcHall ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>ПК-зал (касса приложения)</span><span className={lineValue}>{formatUZS(r.cash.pcHall ?? 0)}</span></div>}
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
              {m.st && <XLine label="Сессии (время и бар на столе)" value={r.card.sessions} tone="card" query={query} details="kind=payments&method=card&source=session" sub />}
              {(r.card.services ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>Салон</span><span className={lineValue}>{formatUZS(r.card.services ?? 0)}</span></div>}
              {m.bar && <XLine label={t.salesLine} value={r.card.bar} tone="card" query={query} details="kind=payments&method=card&source=sale" sub />}
              {(r.card.rooms ?? 0) !== 0 && <XLine label="Номера, доплата при выезде" value={r.card.rooms ?? 0} tone="card" query={query} details="kind=payments&method=card&source=stay" sub />}
              {(r.card.prepaid ?? 0) !== 0 && <XLine label="Предоплата (номера, абонементы)" value={r.card.prepaid ?? 0} tone="card" query={query} details="kind=payments&method=card&source=prepaid" sub />}
              {(r.card.tournaments ?? 0) !== 0 && <XLine label="Взносы за турниры" value={r.card.tournaments ?? 0} tone="card" query={query} details="kind=payments&method=card&source=tournament" sub />}
              {(r.card.tuition ?? 0) !== 0 && <XLine label="Оплата обучения" value={r.card.tuition ?? 0} tone="card" query={query} details="kind=payments&method=card&source=tuition" sub />}
              {(r.card.tips ?? 0) !== 0 && <XLine label="Чаевые официантам (не выручка)" value={r.card.tips ?? 0} tone="card" query={query} details="kind=payments&method=card&source=tip" sub />}
              {(r.card.pcHall ?? 0) !== 0 && <div {...lineRow('sub')}><span className={lineLabel}>ПК-зал (касса приложения)</span><span className={lineValue}>{formatUZS(r.card.pcHall ?? 0)}</span></div>}
              {(m.debts || r.card.debtRepayments !== 0) && <XLine label="Погашённые долги" value={r.card.debtRepayments} tone="card" query={query} details="kind=payments&method=card&source=debt" sub />}
              {r.card.refunds !== 0 && <XLine label="Возвраты на карту" value={r.card.refunds} tone="out" query={query} details="kind=payments&method=card&source=refund" sub />}
              <div {...lineRow('boxed')}><span className={lineLabel}><b>Итого по карте</b></span><span className={lineValue}><Money value={r.card.totalIn} tone="card" /></span></div>
              {m.exp && <XLine label="Расходы картой" value={-r.card.expenses} tone="out" query={query} details="kind=expenses&method=card" />}
              <div {...lineRow('total')}><span className={lineLabel}>Баланс по карте</span><span className={lineValue}><Money value={r.card.net} tone="card" /></span></div>
            </div>
          </Card>}
          </div>

          <div className="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
          {r.bookings && (
            <Card>
              <CardTitle><Icon name="calendar" size={20} /> Брони <Badge tone="info">{r.bookings.total}</Badge></CardTitle>
              <div className={lineStack}>
                <div {...lineRow()}><span className={lineLabel}>Пришли</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{r.bookings.arrived}</span></div>
                <div {...lineRow()}><span className={lineLabel}>Не пришли</span><span className={cn(lineValue, 'text-money-out print:text-black')}>{r.bookings.noShow}</span></div>
                <div {...lineRow()}><span className={lineLabel}>Отменены</span><span className={lineValue}>{r.bookings.cancelled}</span></div>
                {r.bookings.booked > 0 && <div {...lineRow()}><span className={lineLabel}>Ещё ждут</span><span className={lineValue}>{r.bookings.booked}</span></div>}
              </div>
            </Card>
          )}

          {m.debts && <Card className="border-l-[3px] border-l-money-debt">
            <CardTitle><Icon name="debt" size={20} /> Долги и погашения <Badge tone="warning">долги</Badge></CardTitle>
            <div className={lineStack}>
              <XLine label="Новые долги" value={r.debts.issued} tone="debt" query={query} details="kind=debts" />
              {m.st && <XLine label="из сессий" value={r.debts.issuedFromSessions} tone="debt" query={query} details="kind=debts&source=session" sub />}
              {m.bar && <XLine label={`из: ${t.sales.toLowerCase()}`} value={r.debts.issuedFromBar} tone="debt" query={query} details="kind=debts&source=sale" sub />}
              {m.sales && r.debts.issuedManual > 0 && <XLine label="вручную" value={r.debts.issuedManual} tone="debt" query={query} details="kind=debts&source=manual" sub />}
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
          </Card>}
          </div>

          {m.sales && <Card>
            <CardTitle><Icon name="grid" size={20} /> Выручка по направлениям {m.st && <Badge>{r.kpi.sessionsCount} сесс.</Badge>}</CardTitle>
            <div className={lineStack}>
              {m.st && r.directions.byZone.map((t) => (
                <XLine key={t.zone} icon="station" label={`${r.directions.byZone.length > 1 || t.zone ? zoneLabel(t.zone) : 'Точки'} — ${t.sessionsCount} сесс.`} value={t.revenue} query={query} details={`kind=sessions&zone=${encodeURIComponent(t.zone)}`} />
              ))}
              {(r.directions.roomsRevenue ?? 0) > 0 && (
                <div {...lineRow()}>
                  <span className={lineLabel}><Icon name="moon" size={16} /> Номера — {r.directions.staysCount ?? 0} {plural(r.directions.staysCount ?? 0, 'выезд', 'выезда', 'выездов')}</span>
                  <span className={lineValue}><Money value={r.directions.roomsRevenue ?? 0} tone="in" /></span>
                </div>
              )}
              {((r.cash.prepaid ?? 0) + (r.card.prepaid ?? 0)) > 0 && (
                <div {...lineRow('sub')}>
                  <span className={lineLabel}>Предоплата, принятая в этом периоде</span>
                  <span className={lineValue}><Money value={(r.cash.prepaid ?? 0) + (r.card.prepaid ?? 0)} tone="in" /></span>
                </div>
              )}
              {(r.directions.pcRevenue ?? 0) !== 0 && (
                <div {...lineRow()}>
                  <span className={lineLabel}><Icon name="pc" size={16} /> ПК-зал — {r.directions.pcSessionsCount ?? 0} {plural(r.directions.pcSessionsCount ?? 0, 'сессия', 'сессии', 'сессий')}</span>
                  <span className={lineValue}><Money value={r.directions.pcRevenue ?? 0} tone="in" /></span>
                </div>
              )}
              {(r.directions.tuitionRevenue ?? 0) !== 0 && (
                <XLine icon="book" label="Обучение — оплаты за месяц" value={r.directions.tuitionRevenue ?? 0} query={query} details="kind=payments&source=tuition" />
              )}
              {(r.directions.tournamentRevenue ?? 0) !== 0 && (
                <XLine icon="trophy" label="Турниры — взносы" value={r.directions.tournamentRevenue ?? 0} query={query} details="kind=payments&source=tournament" />
              )}
              {(r.directions.servicesRevenue ?? 0) > 0 && (
                <div {...lineRow()}>
                  <span className={lineLabel}><Icon name="scissors" size={16} /> Услуги салона — {r.directions.visitsCount ?? 0} {plural(r.directions.visitsCount ?? 0, "визит", "визита", "визитов")}</span>
                  <span className={lineValue}><Money value={r.directions.servicesRevenue ?? 0} tone="in" /></span>
                </div>
              )}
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
          </Card>}

          {m.exp && r.expensesByCategory.length > 0 && (
            <Card>
              <CardTitle><Icon name="wallet" size={20} /> Куда ушли деньги</CardTitle>
              <ExpenseDonut rows={r.expensesByCategory} />
            </Card>
          )}

          {m.sales && <Card>
            <CardTitle><Icon name="timer" size={20} /> Метрики</CardTitle>
            <div className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4">
              <div className={metric}><div className={metricLabel}>Средний чек</div><div className={metricValue}>{formatUZS(r.kpi.avgCheck)}</div></div>
              {m.st && <div className={metric}><div className={metricLabel}>Средняя сессия</div><div className={metricValue}>{formatDuration(r.kpi.avgSessionMinutes)}</div></div>}
              {m.st && <div className={metric}><div className={metricLabel}>Загрузка точек</div><div className={metricValue}>{r.kpi.occupancyPct}%</div></div>}
              {m.bar && <div className={metric}><div className={metricLabel}>Маржа {t.sales === 'Бар' ? 'бара' : 'продаж'}</div><div className={metricValue}>{r.kpi.barMarginPct}%</div></div>}
            </div>
          </Card>}

          {m.sales && r.days.length > 1 && (
            <Card>
              <CardTitle><Icon name="chart" size={20} /> Выручка по дням</CardTitle>
              <RevenueChart days={r.days} />
            </Card>
          )}

          {m.sales && <Card>
            <CardTitle><Icon name="clock" size={20} /> Загрузка по часам</CardTitle>
            <HourHeat hours={r.byHour} />
            <div className="text-muted-foreground mt-3" style={{ fontSize: 12 }}>Чем ярче час — тем больше выручки (по времени закрытия).</div>
          </Card>}

          {m.st && r.byStation.length > 0 && (
            <Card>
              <CardTitle><Icon name="station" size={20} /> По точкам</CardTitle>
              <div className={barList}>
                {r.byStation.map((s) => (
                  <div className={barRow} key={s.stationId}>
                    <span style={{ overflowWrap: 'anywhere' }}>{s.name}<div className="text-faint" style={{ fontSize: 12 }}>{s.sessionsCount} сесс. · {formatDuration(s.totalMinutes)}</div></span>
                    <span className={barTrack}><span className={barFill} style={{ display: 'block', width: `${(s.revenue / Math.max(...r.byStation.map((x) => x.revenue), 1)) * 100}%` }} /></span>
                    <b className="tabular-nums">{formatUZS(s.revenue)}</b>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {m.sales && r.byEmployee.length > 0 && (
            <Card>
              <CardTitle><Icon name="users" size={20} /> По сотрудникам</CardTitle>
              <div className={cardList}>
                {r.byEmployee.map((e) => (
                  <div {...cardItem()} key={e.userId} style={{ background: 'var(--surface-2)' }}>
                    <div className={itemMain}>
                      <div className={itemTitle}>{e.name}</div>
                      <div className={itemSub}>{m.st ? `${e.sessions} сесс. · ` : ''}{e.sales} {t.sales === 'Бар' ? 'чеков бара' : 'чеков'} · ср. чек {formatUZS(e.avgCheck)}</div>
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
          )}

          {earnings.length > 0 && (
            <Card>
              <CardTitle><Icon name="scissors" size={20} /> Мастера</CardTitle>
              <div className={cardList}>
                {earnings.map((e) => (
                  <div {...cardItem()} key={e.masterId} style={{ background: 'var(--surface-2)' }}>
                    <div className={itemMain}>
                      <div className={itemTitle}>{e.name}</div>
                      <div className={itemSub}>
                        {e.visits} {plural(e.visits, 'клиент', 'клиента', 'клиентов')} · услуги {formatUZS(e.services)}
                        {e.products ? ` · товары ${formatUZS(e.products)}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-col items-end">
                      <b className="tabular-nums">{formatUZS(e.commission)}</b>
                      <span className="text-[12px] text-muted-foreground">мастеру</span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {m.bar && r.topProducts.length > 0 && (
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
          )}

          {m.sales && r.discountReasons.length > 0 && (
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
          )}
        </div>
  );
}
