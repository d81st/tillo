/** @jsxImportSource solid-js */
import { createMemo, For, Index, Show, type Accessor, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { EXPENSE_LABELS, formatDate, formatDateTime, formatUZS, kgText } from '../../../shared/format';
import { screens, type ReportLine, type ReportScreen } from '../../../shared/screens';
import type { ExpenseCategory, ModuleKey } from '../../../shared/types';
import { Sparkline } from '../../pult/components/Sparkline.solid';
import { createCashLines } from '../../shift/shift.lines.solid';
import type { Channel } from '../../shift/shift.types';
import { useAuth } from '../../../solid/shared/auth';
import { Icon } from '../../../solid/shared/icons.solid';
import { useTerms } from '../../../solid/shared/industry';
import { ScreenPart } from '../../../solid/shared/ScreenPart.solid';
import { Alert, Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Badge, EmptyState, Money, cardItem, cardList, itemMain, itemSub, itemTitle, kpi, kpiLabel, kpiSub, kpiValue, lineLabel, lineRow, lineStack, lineValue } from '../../../solid/shared/ui';
import { metric, metricLabel, metricValue, trend, type ReportModules } from '../reports.csv';
import type { Report } from '../reports.types';
import { HourHeat, PeriodCompare, RevenueChart } from './charts.solid';
import { KpiCard } from './KpiCard.solid';
import { pctChange } from './kpi.classes';
import { ExpenseDonut, XLine } from './parts.solid';

/** Строки отчёта: с раскрытием до операций или просто сумма. По месту (Index): живое обновление не сворачивает раскрытое */
function Lines(props: { lines: ReportLine[]; query: string }) {
  return (
    <Index each={props.lines}>
      {(l) => (
        <Show
          when={l().details}
          fallback={
            <div {...lineRow(l().sub ? 'sub' : undefined)}>
              <span class={lineLabel}>
                <Show when={l().icon}>
                  <Icon name={l().icon!} size={16} />
                </Show>{' '}
                {l().label}
              </span>
              <span class={lineValue}>
                <Money value={l().value} tone={l().tone} />
              </span>
            </div>
          }
        >
          <XLine icon={l().icon} label={l().label} value={l().value} tone={l().tone} query={props.query} details={l().details} sub={l().sub} />
        </Show>
      )}
    </Index>
  );
}

/** Части отчёта модулей: описание и включён ли модуль (как useReportScreens у React) */
export function createReportScreens(): Accessor<Array<{ rep: ReportScreen; on: boolean }>> {
  const { hasModule } = useAuth();
  return createMemo(() => screens().flatMap((s) => (s.report ? [{ rep: s.report, on: hasModule(s.module as ModuleKey) }] : [])));
}

/** Карточка ленты: ключ (порядок) и как её нарисовать. Список меняется, только если меняется набор карточек */
type Item = { key: string; order: number; render: () => JSX.Element };
const sameKeys = (a: Item[], b: Item[]) => a.length === b.length && a.every((x, i) => x.key === b[i].key);
const sorted = (items: Item[]) => [...items].sort((a, b) => a.order - b.order);

/** Лента отчёта: широкие карточки (направления 10, по дням 40, по часам 50) — во всю ширину, остальные на компьютере — двумя колонками */
const WIDE = new Set([10, 40, 50]);

/**
 * Тело отчёта (как ReportBody.tsx). Набор карточек зависит от модулей и от того, есть ли у карточки данные; суммы внутри
 * читаются живыми — новый отчёт (живые данные) меняет цифры, а карточки и раскрытые строки остаются на месте.
 */
export function ReportBody(props: { r: Report; m: ReportModules; query: string; prevWord: string }) {
  const t = useTerms();
  const mods = createReportScreens();
  const cashLines = createCashLines();
  const r = () => props.r;
  const m = () => props.m;
  const lines = (pick: (rep: ReportScreen) => ReportScreen['directions']) =>
    mods().flatMap(({ rep, on }) => {
      const x = pick(rep);
      return x ? [{ order: x.order, lines: () => x.lines(r(), on) }] : [];
    });
  const parts = (slot: 'side' | 'main'): Item[] =>
    mods().flatMap(({ rep, on }, mi) =>
      (rep.parts ?? [])
        .map((p, i) => ({ p, i }))
        .filter(({ p }) => p.slot === slot && (p.when ? p.when(r(), on) : on))
        .map(({ p, i }) => ({ key: `part-${slot}-${mi}-${i}`, order: p.order, render: () => <ScreenPart load={p.load} props={{ get r() { return props.r; }, get query() { return props.query; } }} /> })),
    );
  const badge = () => mods().map(({ rep, on }) => (on ? rep.badge?.(r()) : null)).find(Boolean);
  const cashCard = (ch: () => Channel, tone?: 'card') => (
    <For each={cashLines().visible(ch())}>
      {(l) => (
        <Show
          when={l.source}
          fallback={
            <div {...lineRow('sub')}>
              <span class={lineLabel}>{l.label}</span>
              <span class={lineValue}>{formatUZS(cashLines().value(ch(), l))}</span>
            </div>
          }
        >
          <XLine label={l.label} value={cashLines().value(ch(), l)} tone={tone} query={props.query} details={`kind=payments&method=${tone ?? 'cash'}&source=${l.source}`} sub />
        </Show>
      )}
    </For>
  );
  const ordered = (fn: () => Item[]) => createMemo(() => sorted(fn()), [], { equals: sameKeys });
  const debtLines = ordered(() => [
    ...lines((rep) => rep.debts).map((x) => ({ key: `d${x.order}`, order: x.order, render: () => <Lines lines={x.lines()} query={props.query} /> })),
    ...(m().bar ? [{ key: 'bar', order: 20, render: () => <XLine label={`из: ${t().sales.toLowerCase()}`} value={r().debts.issuedFromBar} tone="debt" query={props.query} details="kind=debts&source=sale" sub /> }] : []),
    ...(m().sales && r().debts.issuedManual > 0 ? [{ key: 'manual', order: 30, render: () => <XLine label="вручную" value={r().debts.issuedManual} tone="debt" query={props.query} details="kind=debts&source=manual" sub /> }] : []),
  ]);
  const directionLines = ordered(() => [
    ...lines((rep) => rep.directions).map((x) => ({ key: `l${x.order}`, order: x.order, render: () => <Lines lines={x.lines()} query={props.query} /> })),
    ...((r().cash.prepaid ?? 0) + (r().card.prepaid ?? 0) > 0
      ? [
          {
            key: 'prepaid',
            order: 25,
            render: () => (
              <div {...lineRow('sub')}>
                <span class={lineLabel}>Предоплата, принятая в этом периоде</span>
                <span class={lineValue}>
                  <Money value={(r().cash.prepaid ?? 0) + (r().card.prepaid ?? 0)} tone="in" />
                </span>
              </div>
            ),
          },
        ]
      : []),
  ]);
  const sideItems = ordered(() => [...parts('side'), ...(m().debts ? [{ key: 'debts', order: 20, render: () => <DebtsCard /> }] : [])]);
  const mainItems = ordered(() => [
    ...parts('main'),
    ...(m().sales ? [{ key: 'directions', order: 10, render: () => <DirectionsCard /> }] : []),
    ...(m().exp && r().expensesByCategory.length > 0
      ? [
          {
            key: 'expenses',
            order: 20,
            render: () => (
              <Card>
                <CardTitle>
                  <Icon name="wallet" size={20} /> Куда ушли деньги
                </CardTitle>
                <ExpenseDonut rows={r().expensesByCategory} />
              </Card>
            ),
          },
        ]
      : []),
    ...(m().sales ? [{ key: 'metrics', order: 30, render: () => <MetricsCard /> }] : []),
    ...(m().sales && r().days.length > 1
      ? [
          {
            key: 'days',
            order: 40,
            render: () => (
              <Card>
                <CardTitle>
                  <Icon name="chart" size={20} /> Выручка по дням
                </CardTitle>
                <RevenueChart days={r().days} />
              </Card>
            ),
          },
        ]
      : []),
    ...(m().sales
      ? [
          {
            key: 'hours',
            order: 50,
            render: () => (
              <Card>
                <CardTitle>
                  <Icon name="clock" size={20} /> Загрузка по часам
                </CardTitle>
                <HourHeat hours={r().byHour} />
                <div class="text-muted-foreground mt-3" style={{ 'font-size': '12px' }}>
                  Чем ярче час — тем больше выручки (по времени закрытия).
                </div>
              </Card>
            ),
          },
        ]
      : []),
    ...(m().sales && r().byEmployee.length > 0 ? [{ key: 'employees', order: 70, render: () => <EmployeesCard /> }] : []),
    ...(m().bar && r().topProducts.length > 0 ? [{ key: 'top', order: 90, render: () => <TopCard /> }] : []),
    ...(m().sales && r().discountReasons.length > 0 ? [{ key: 'discounts', order: 100, render: () => <DiscountsCard /> }] : []),
  ]);

  const DebtsCard = () => (
    <Card class="border-l-[3px] border-l-money-debt">
      <CardTitle>
        <Icon name="debt" size={20} /> Долги и погашения <Badge tone="warning">долги</Badge>
      </CardTitle>
      <div class={lineStack}>
        <XLine label="Новые долги" value={r().debts.issued} tone="debt" query={props.query} details="kind=debts" />
        <For each={debtLines()}>{(x) => x.render()}</For>
        <XLine label="Погашено старых" value={r().debts.repaid} tone="in" query={props.query} details="kind=payments&source=debt" />
        <div {...lineRow('sub')}>
          <span class={lineLabel}>наличными</span>
          <span class={lineValue}>
            <Money value={r().debts.repaidCash} />
          </span>
        </div>
        <div {...lineRow('sub')}>
          <span class={lineLabel}>картой</span>
          <span class={lineValue}>
            <Money value={r().debts.repaidCard} tone="card" />
          </span>
        </div>
        <Show when={r().debts.repaidPending > 0}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>ждёт утверждения владельцем</span>
            <span class={lineValue}>
              <Money value={r().debts.repaidPending} tone="debt" />
            </span>
          </div>
        </Show>
        <Show when={r().debts.repaidDisputed > 0}>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>«не сходится»</span>
            <span class={lineValue}>
              <Money value={r().debts.repaidDisputed} tone="out" />
            </span>
          </div>
        </Show>
        <Show when={r().debts.writtenOff > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>Списано</span>
            <span class={lineValue}>
              <Money value={-r().debts.writtenOff} tone="out" />
            </span>
          </div>
        </Show>
      </div>
      <Alert variant="warning" class="mt-3">
        <Icon name="alert" size={20} />
        <span>
          Всего непогашено по системе: <b class="text-money-debt print:text-black">{formatUZS(r().debts.outstandingTotal)}</b> ({r().debts.outstandingCustomers} клиентов)
        </span>
      </Alert>
    </Card>
  );

  const DirectionsCard = () => (
    <Card>
      <CardTitle>
        <Icon name="grid" size={20} /> Выручка по направлениям{' '}
        <Show when={badge()}>
          <Badge>{badge()}</Badge>
        </Show>
      </CardTitle>
      <div class={lineStack}>
        <For each={directionLines()}>{(x) => x.render()}</For>
        <Show when={m().bar}>
          <XLine icon="cup" label={`${t().sales} — ${r().directions.barSalesCount} чеков`} value={r().directions.barRevenue} query={props.query} details="kind=bar" />
          <Show when={(r().directions.returns ?? 0) > 0}>
            <div {...lineRow('sub')}>
              <span class={lineLabel}>в том числе возвраты покупателей — {r().directions.returnsCount ?? 0}</span>
              <span class={lineValue}>
                <Money value={-(r().directions.returns ?? 0)} tone="out" />
              </span>
            </div>
          </Show>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>Себестоимость (COGS)</span>
            <span class={lineValue}>
              <Money value={-r().directions.cogs} tone="out" />
            </span>
          </div>
          <div {...lineRow('sub')}>
            <span class={lineLabel}>Чистая маржа</span>
            <span class={lineValue}>
              <Money value={r().directions.barMargin} tone="in" />
            </span>
          </div>
        </Show>
        <XLine icon="tag" label="Скидки" value={-r().directions.discounts} tone="out" query={props.query} details="kind=discounts" />
        <Show when={m().exp}>
          <XLine icon="wallet" label="Расходы" value={-r().directions.expenses} tone="out" query={props.query} details="kind=expenses" />
          <Index each={r().expensesByCategory}>
            {(e) => <XLine label={EXPENSE_LABELS[e().category as ExpenseCategory] ?? e().category} value={-e().total} tone="out" query={props.query} details={`kind=expenses&category=${e().category}`} sub />}
          </Index>
        </Show>
        <div {...lineRow('total')}>
          <span class={lineLabel}>Чистая прибыль</span>
          <span class={lineValue}>
            <Money value={r().directions.netProfit} tone={r().directions.netProfit >= 0 ? 'in' : 'out'} />
          </span>
        </div>
      </div>
    </Card>
  );

  const MetricsCard = () => (
    <Card>
      <CardTitle>
        <Icon name="timer" size={20} /> Метрики
      </CardTitle>
      <div class="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
        <Index each={mods().flatMap(({ rep, on }) => (on && rep.metrics ? rep.metrics(r()) : []))}>
          {(x) => (
            <div class={metric}>
              <div class={metricLabel}>{x().label}</div>
              <div class={metricValue}>{x().value}</div>
            </div>
          )}
        </Index>
        <Show when={m().bar}>
          <div class={metric}>
            <div class={metricLabel}>Маржа {t().sales === 'Бар' ? 'бара' : 'продаж'}</div>
            <div class={metricValue}>{r().kpi.barMarginPct}%</div>
          </div>
        </Show>
      </div>
    </Card>
  );

  const EmployeesCard = () => (
    <Card>
      <CardTitle>
        <Icon name="users" size={20} /> По сотрудникам
      </CardTitle>
      <div class={cardList}>
        <Index each={r().byEmployee}>
          {(e) => (
            <div {...cardItem()} style={{ background: 'var(--surface-2)' }}>
              <div class={itemMain}>
                <div class={itemTitle}>{e().name}</div>
                <div class={itemSub}>
                  {mods()
                    .map(({ rep, on }) => (on && rep.employeeSub ? rep.employeeSub(e()) : ''))
                    .join('')}
                  {e().sales} {t().sales === 'Бар' ? 'чеков бара' : 'чеков'} · ср. чек {formatUZS(e().avgCheck)}
                </div>
                <Show when={e().discounts > 0 || e().shortage !== 0}>
                  <div class={itemSub}>
                    <Show when={e().discounts > 0}>скидки {formatUZS(e().discounts)} </Show>
                    <Show when={e().shortage < 0}>
                      <span class="text-money-out print:text-black">· недостача {formatUZS(-e().shortage)}</span>
                    </Show>
                    <Show when={e().shortage > 0}>
                      <span class="text-money-debt print:text-black">· излишек {formatUZS(e().shortage)}</span>
                    </Show>
                  </div>
                </Show>
              </div>
              <b class="tabular-nums">{formatUZS(e().revenue)}</b>
            </div>
          )}
        </Index>
      </div>
    </Card>
  );

  const TopCard = () => (
    <Card>
      <CardTitle>
        <Icon name="cup" size={20} /> Топ товаров
      </CardTitle>
      <div class={lineStack}>
        <Index each={r().topProducts}>
          {(p) => (
            <div {...lineRow()}>
              <span class={lineLabel}>
                <span>
                  {p().name}
                  <small style={{ display: 'block' }}>
                    {p().qtyUnit === 1000 ? `${kgText(p().qty)} кг` : `${p().qty} шт`} · маржа {formatUZS(p().revenue - p().cogs)}
                  </small>
                </span>
              </span>
              <span class={lineValue}>{formatUZS(p().revenue)}</span>
            </div>
          )}
        </Index>
      </div>
    </Card>
  );

  const DiscountsCard = () => (
    <Card>
      <CardTitle>
        <Icon name="tag" size={20} /> Причины скидок
      </CardTitle>
      <div class={lineStack}>
        <Index each={r().discountReasons}>
          {(d) => (
            <div {...lineRow()}>
              <span class={lineLabel}>
                {d().reason} <small>× {d().count}</small>
              </span>
              <span class={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(d().total)}</span>
            </div>
          )}
        </Index>
      </div>
    </Card>
  );

  const empty = () => (r().kpi.checksCount ?? 0) === 0 && r().directions.barRevenue === 0 && r().cash.totalIn === 0 && r().card.totalIn === 0 && r().debts.issued === 0;
  const lastDay = () => formatDate(new Date(new Date(r().to).getTime() - 1));
  return (
    <div class="flex flex-col gap-2.5 mt-3">
      <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
        {r().shiftId ? `${r().label} · с ${formatDateTime(r().from)}` : formatDate(r().from) === lastDay() ? formatDate(r().from) : `${formatDate(r().from)} — ${lastDay()}`}
      </div>
      <Show when={!m().sales && m().debts}>
        <div class="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4">
          <div class={kpi('debt')}>
            <span class={kpiLabel}>
              <Icon name="debt" size={16} />
              Новые долги
            </span>
            <span class={kpiValue}>{formatUZS(r().debts.issued)}</span>
          </div>
          <div class={kpi('in')}>
            <span class={kpiLabel}>
              <Icon name="check" size={16} />
              Погашено
            </span>
            <span class={kpiValue}>{formatUZS(r().debts.repaid)}</span>
            <span class={kpiSub}>
              наличными {formatUZS(r().debts.repaidCash)} · картой {formatUZS(r().debts.repaidCard)}
            </span>
          </div>
          <div class={kpi()}>
            <span class={kpiLabel}>
              <Icon name="shield" size={16} />
              Ждёт утверждения
            </span>
            <span class={kpiValue}>{formatUZS(r().debts.repaidPending + r().debts.repaidDisputed)}</span>
          </div>
          <div class={kpi('out')}>
            <span class={kpiLabel}>
              <Icon name="alert" size={16} />
              Непогашено всего
            </span>
            <span class={kpiValue}>{formatUZS(r().debts.outstandingTotal)}</span>
            <span class={kpiSub}>{r().debts.outstandingCustomers} клиентов</span>
          </div>
        </div>
      </Show>
      <Show when={m().sales}>
        <div class="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-3">
          <KpiCard
            icon="chart"
            label="Выручка"
            tone="in"
            value={formatUZS(r().kpi.revenue)}
            pct={r().compare?.revenueDeltaPct ?? null}
            footnote={<span class="block pr-24 max-[1024px]:pr-0">{r().compare ? `${props.prevWord}: ${formatUZS(r().compare!.revenue)}` : 'общая выручка'}</span>}
          >
            <Sparkline values={trend(r())} />
          </KpiCard>
          <KpiCard
            icon="check"
            label="Чистая прибыль"
            tone={r().kpi.netProfit >= 0 ? 'in' : 'out'}
            value={formatUZS(r().kpi.netProfit)}
            pct={r().compare ? pctChange(r().kpi.netProfit, r().compare!.netProfit) : null}
            footnote={`рентабельность ${r().kpi.profitabilityPct}%${r().compare ? ` · ${props.prevWord}: ${formatUZS(r().compare!.netProfit)}` : ''}`}
          />
          <KpiCard
            icon="receipt"
            label="Чеков"
            value={(r().kpi.checksCount ?? r().kpi.sessionsCount).toLocaleString('ru-RU')}
            pct={r().compare?.checks !== undefined ? pctChange(r().kpi.checksCount ?? 0, r().compare!.checks) : null}
            footnote={r().compare?.checks !== undefined ? `${props.prevWord}: ${r().compare!.checks}` : 'сессии, визиты и продажи'}
          />
          <KpiCard
            icon="tag"
            label="Средний чек"
            value={formatUZS(r().kpi.avgCheck)}
            pct={r().compare?.avgCheck ? pctChange(r().kpi.avgCheck, r().compare!.avgCheck) : null}
            footnote={r().compare?.avgCheck ? `${props.prevWord}: ${formatUZS(r().compare!.avgCheck!)}` : 'выручка на один чек'}
          />
          <KpiCard icon="cash" label="Чистые наличные" tone="in" value={formatUZS(r().kpi.cashNet)} pct={r().compare?.cashNet !== undefined ? pctChange(r().kpi.cashNet, r().compare!.cashNet) : null} footnote="приход наличными − расходы наличными" />
          <KpiCard icon="card" label="Баланс по карте" tone="card" value={formatUZS(r().kpi.cardNet)} pct={r().compare?.cardNet !== undefined ? pctChange(r().kpi.cardNet, r().compare!.cardNet) : null} footnote="приход картой − расходы картой" />
        </div>
      </Show>
      {/* Сравнивать не с чем (прошлые периоды пустые) — графика нет; другой период — сравнение заново (выбранный столбик — текущий) */}
      <Show when={m().sales && r().history && r().history!.length > 1 && r().history!.slice(0, -1).some((h) => h.revenue !== 0) ? `${r().from}-${r().history!.length}` : null} keyed>
        {(_key) => <PeriodCompare history={r().history!} />}
      </Show>

      <Show when={empty()}>
        <Card>
          <EmptyState icon="chart" title="За период операций нет" text="Выберите другой период." />
        </Card>
      </Show>

      <div class="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
        <Show when={m().sales}>
          <Card class="border-l-[3px] border-l-money-in">
            <CardTitle>
              <Icon name="cash" size={20} /> Наличные: движение по кассе <Badge tone="success">касса</Badge>
            </CardTitle>
            <div class={lineStack}>
              {cashCard(() => r().cash)}
              <Show when={m().debts || r().cash.debtRepayments !== 0}>
                <XLine label="Погашённые долги" value={r().cash.debtRepayments} query={props.query} details="kind=payments&method=cash&source=debt" sub />
              </Show>
              <Show when={r().cash.refunds !== 0}>
                <XLine label="Возвраты клиентам" value={r().cash.refunds} tone="out" query={props.query} details="kind=payments&method=cash&source=refund" sub />
              </Show>
              <div {...lineRow('boxed')}>
                <span class={lineLabel}>
                  <b>Итого наличных приход</b>
                </span>
                <span class={lineValue}>
                  <Money value={r().cash.totalIn} tone="in" />
                </span>
              </div>
              <Show when={m().exp}>
                <XLine label="Наличные расходы" value={-r().cash.expenses} tone="out" query={props.query} details="kind=expenses&method=cash" />
              </Show>
              <div {...lineRow('total')}>
                <span class={lineLabel}>Чистая касса</span>
                <span class={lineValue}>
                  <Money value={r().cash.net} tone="in" />
                </span>
              </div>
            </div>
          </Card>
          <Card class="border-l-[3px] border-l-money-card">
            <CardTitle>
              <Icon name="card" size={20} /> Карта / терминал <Badge tone="info">безнал</Badge>
            </CardTitle>
            <div class={lineStack}>
              {cashCard(() => r().card, 'card')}
              <Show when={m().debts || r().card.debtRepayments !== 0}>
                <XLine label="Погашённые долги" value={r().card.debtRepayments} tone="card" query={props.query} details="kind=payments&method=card&source=debt" sub />
              </Show>
              <Show when={r().card.refunds !== 0}>
                <XLine label="Возвраты на карту" value={r().card.refunds} tone="out" query={props.query} details="kind=payments&method=card&source=refund" sub />
              </Show>
              <div {...lineRow('boxed')}>
                <span class={lineLabel}>
                  <b>Итого по карте</b>
                </span>
                <span class={lineValue}>
                  <Money value={r().card.totalIn} tone="card" />
                </span>
              </div>
              <Show when={m().exp}>
                <XLine label="Расходы картой" value={-r().card.expenses} tone="out" query={props.query} details="kind=expenses&method=card" />
              </Show>
              <div {...lineRow('total')}>
                <span class={lineLabel}>Баланс по карте</span>
                <span class={lineValue}>
                  <Money value={r().card.net} tone="card" />
                </span>
              </div>
            </div>
          </Card>
        </Show>
      </div>

      <div class="flex flex-col gap-2.5 empty:hidden min-[1200px]:grid min-[1200px]:grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] min-[1200px]:items-start">
        <For each={sideItems()}>{(x) => x.render()}</For>
      </div>

      <For each={mainItems().filter((x) => WIDE.has(x.order))}>{(x) => x.render()}</For>
      <div class="flex flex-col gap-2.5 [&>[data-slot=card]]:m-0 min-[1200px]:block min-[1200px]:columns-2 min-[1200px]:gap-x-2.5 min-[1200px]:[&>[data-slot=card]]:mb-2.5 min-[1200px]:[&>[data-slot=card]]:break-inside-avoid">
        <For each={mainItems().filter((x) => !WIDE.has(x.order))}>{(x) => x.render()}</For>
      </div>
    </div>
  );
}
