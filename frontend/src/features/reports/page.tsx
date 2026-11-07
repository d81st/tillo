import { useState } from 'react';
import { BRAND } from '../../shared/brand';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { usePolling, useStoredState } from '../../shared/hooks';
import {
  addDays,
  EXPENSE_LABELS,
  formatDate,
  formatDateTime,
  formatDuration,
  formatUZS,
  isoDate,
  kgText,
  plural,
  todayISO,
  zoneLabel,
} from '../../shared/format';
import { Icon } from '../../shared/icons';
import { Sparkline } from '../pult/ui/parts';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Badge, Button, Chips, EmptyState, ErrorState, Field, Money, SkeletonGrid, Toolbar, cardItem, cardList, itemMain, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, barFill, barList, barRow, barTrack, periodPanel, kpi, kpiLabel, kpiValue, kpiSub } from '../../shared/ui/index';
import type { ExpenseCategory, MasterEarning, Report } from '../../shared/types';
import RevenueChart, { HourHeat } from './ui/RevenueChart';
import { period } from '../../shared/validate';
import DatePicker from '../../shared/DatePicker';
import { useTerms } from '../../shared/industry';
import { cn } from '@/lib/utils';
import { KpiCard, pctChange } from './ui/KpiCard';
import PeriodCompare from './ui/PeriodCompare';
import { ExpenseDonut, XLine, exportCsv, metric, metricLabel, metricValue, trend, type ReportModules } from './ui/parts';
import { Card, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';

type Preset = 'shift' | 'today' | 'yesterday' | '7d' | 'month' | 'prev_month' | 'custom';

function presetRange(p: Preset, custom: { from: string; to: string }): string {
  const today = todayISO();
  const d = new Date();
  switch (p) {
    case 'shift':
      return 'shift=current';
    case 'today':
      return `from=${today}&to=${today}`;
    case 'yesterday':
      return `from=${addDays(today, -1)}&to=${addDays(today, -1)}`;
    case '7d':
      return `from=${addDays(today, -6)}&to=${today}`;
    case 'month':
      return `from=${isoDate(new Date(d.getFullYear(), d.getMonth(), 1))}&to=${today}`;
    case 'prev_month':
      return `from=${isoDate(new Date(d.getFullYear(), d.getMonth() - 1, 1))}&to=${isoDate(new Date(d.getFullYear(), d.getMonth(), 0))}`;
    case 'custom':
      return `from=${custom.from}&to=${custom.to}`;
  }
}

export default function ReportsPage() {
  const { summary } = useSummary();
  const { hasModule } = useAuth();
  const t = useTerms();
  const m: ReportModules = {
    st: hasModule('stations'),
    bar: hasModule('bar'),
    exp: hasModule('expenses'),
    sales: hasModule('stations') || hasModule('bar'),
    debts: hasModule('debts'),
  };
  const [preset, setPreset] = useStoredState<Preset>('tillo.reports.preset', 'today');
  const [custom, setCustom] = useState({ from: addDays(todayISO(), -6), to: todayISO() });
  const effective: Preset = preset === 'shift' && summary && !summary.shift ? 'today' : preset;
  const query = presetRange(effective, custom);
  const rep = usePolling(() => api<Report>(`/api/reports?${query}`), 60000, [query]);
  // Салон: заработок мастеров за тот же период
  const earnings = usePolling(
    () => (hasModule('salon') ? api<MasterEarning[]>(`/api/salon/earnings?${query}`) : Promise.resolve([] as MasterEarning[])),
    60000,
    [query],
  );
  usePageRefresh(rep.refresh);
  const r = rep.data;
  // С чем сравниваем: «вчера», «позавчера» или «прошлые 7 дн.»
  const prevWord = (() => {
    if (!r) return '';
    const days = Math.max(1, Math.round((new Date(r.to).getTime() - new Date(r.from).getTime()) / 86_400_000));
    if (days > 1) return `прошлые ${days} дн.`;
    const day = isoDate(new Date(new Date(r.to).getTime() - 1));
    if (day === todayISO()) return 'вчера';
    if (day === addDays(todayISO(), -1)) return 'позавчера';
    return 'днём раньше';
  })();

  return (
    <div>
      <Toolbar updatedAt={rep.updatedAt} onRefresh={rep.refresh}>
        <Button tone="secondary" size="sm" icon="printer" onClick={() => window.print()} disabled={!r}>
          Печать
        </Button>
        <Button tone="secondary" size="sm" icon="download" onClick={() => r && exportCsv(r, m)} disabled={!r}>
          CSV
        </Button>
      </Toolbar>

      <Chips scroll
        options={[
          ...(summary?.shift ? [{ value: 'shift' as Preset, label: 'Текущая смена' }] : []),
          { value: 'today', label: 'Сегодня' },
          { value: 'yesterday', label: 'Вчера' },
          { value: '7d', label: '7 дней' },
          { value: 'month', label: 'Этот месяц' },
          { value: 'prev_month', label: 'Прошлый месяц' },
          { value: 'custom', label: 'Период' },
        ]}
        value={effective}
        onChange={setPreset}
      />
      {effective === 'custom' && (
        <div className={periodPanel}>
          <Field label="С">
            {/* «С» позже «По» не бывает: вторая дата подстраивается */}
            <DatePicker value={custom.from} max={custom.to} ariaLabel="Период с" onChange={(v) => setCustom({ from: v, to: v > custom.to ? v : custom.to })} />
          </Field>
          <Field label="По" error={period(custom.from, custom.to) || undefined}>
            <DatePicker value={custom.to} min={custom.from} ariaLabel="Период по" onChange={(v) => setCustom({ from: v < custom.from ? v : custom.from, to: v })} />
          </Field>
        </div>
      )}

      <div className="hidden print:block" style={{ margin: '8px 0 12px' }}>
        <h2>{summary?.club.name ?? BRAND.name} — отчёт: {r?.label}</h2>
      </div>

      {rep.error && <div className="mt-3"><ErrorState message={rep.error} onRetry={rep.refresh} /></div>}
      {rep.loading && !r ? (
        <div className="mt-3"><SkeletonGrid count={4} className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4" /></div>
      ) : r ? (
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
              {m.bar && <XLine label={t.salesLine} value={r.card.bar} tone="card" query={query} details="kind=payments&method=card&source=sale" sub />}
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

          {(earnings.data ?? []).length > 0 && (
            <Card>
              <CardTitle><Icon name="scissors" size={20} /> Мастера</CardTitle>
              <div className={cardList}>
                {(earnings.data ?? []).map((e) => (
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
      ) : null}
    </div>
  );
}
