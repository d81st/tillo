/** @jsxImportSource solid-js */
import { For, Index, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { activityPaid } from '../../../shared/activity';
import { formatNumber, formatTime, formatUZS, kgText, plural } from '../../../shared/format';
import type { Terms } from '../../../shared/industry.terms';
import { screens, type ActivityItem } from '../../../shared/screens';
import type { ModuleKey, Summary } from '../../../shared/types';
import type { Report } from '../../reports/reports.types';
import { useAuth } from '../../../solid/shared/auth';
import { useTerms } from '../../../solid/shared/industry';
import { Link } from '../../../solid/shared/Link.solid';
import { SkeletonBar } from '../../../solid/components/ui/parts.solid';
import { lineLabel, lineRow, lineStack, lineValue } from '../../../solid/shared/ui';
import { CountUp, calm } from './parts.solid';

/* ==================== «Только что» ==================== */

/** Событие ленты: виды ядра — продажа, погашение, долг, расход; остальные (сессии, записи) подписывают модули */
function describe(r: ActivityItem, t: Terms): { title: string; detail: string; color?: string } {
  const money = r.amount !== null ? formatUZS(r.amount) : '';
  switch (r.kind) {
    case 'sale':
      return { title: t.sales, detail: [r.minutes ? `${r.minutes} ${plural(r.minutes, 'позиция', 'позиции', 'позиций')}` : '', activityPaid(r)].filter(Boolean).join(' · ') };
    case 'repay':
      return { title: 'Погашение долга', detail: [r.client, activityPaid(r)].filter(Boolean).join(' · '), color: 'text-money-in' };
    case 'debt':
      return { title: 'Новый долг', detail: [r.client, money].filter(Boolean).join(' · '), color: 'text-money-debt' };
    case 'expense':
      return { title: 'Расход', detail: [r.place, money].filter(Boolean).join(' · '), color: 'text-money-out' };
  }
  for (const x of screens()) {
    const f = x.activity?.[r.kind];
    if (f) return f(r);
  }
  return { title: r.kind, detail: [r.place, money, r.client].filter(Boolean).join(' · ') };
}

/** Лента «Только что» (как ActivityFeed): новое событие встаёт сверху, остальные строки не перерисовываются */
export function ActivityFeed(props: { rows: ActivityItem[] | null }) {
  const t = useTerms();
  return (
    <Show when={props.rows} fallback={<SkeletonBar style={{ height: '120px' }} />}>
      {(rows) => (
        <Show when={rows().length > 0} fallback={<div class={calm}>За последние часы событий нет.</div>}>
          <ul class="flex list-none flex-col">
            <For each={rows()}>
              {(r) => {
                const d = () => describe(r, t());
                return (
                  <li class="grid grid-cols-[44px_minmax(0,1fr)] gap-2.5 border-t border-border py-2 text-[13px] first:border-t-0 first:pt-0">
                    <time class="pt-px font-mono text-[12px] font-bold tracking-[-0.01em] text-faint tabular-nums">{formatTime(r.at)}</time>
                    <span>
                      <b class={d().color}>{d().title}</b>
                      {d().detail ? ` · ${d().detail}` : ''}
                      <Show when={r.by}>
                        <small class="text-faint"> — {r.by}</small>
                      </Show>
                    </span>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      )}
    </Show>
  );
}

/* ==================== Деньги ==================== */

/** Крупная сумма панели и подпись под ней */
const big = 'font-mono text-[30px] leading-[1.1] font-extrabold tracking-[-0.01em] tabular-nums';
const cap = 'text-[12px] text-muted-foreground';
const split = 'mt-1.5 flex h-3 overflow-hidden rounded-[99px] bg-surface-2 [&>i]:block [&>i]:h-full [&>i]:[transition:width_0.8s]';
const splitLegend =
  'flex flex-wrap justify-between gap-2.5 text-[12.5px] text-muted-foreground [&_b]:text-foreground [&_b]:tabular-nums [&_i]:inline-block [&_i]:size-[9px] [&_i]:rounded-[3px] [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5';
const SW = { bar: 'bg-money-debt', cash: 'bg-money-in', card: 'bg-money-card' };

/** «Деньги сегодня» (как MoneyToday): полосы меняют ширину плавно, когда пришла оплата */
export function MoneyToday(props: { r: Report }) {
  const t = useTerms();
  const { hasModule } = useAuth();
  const r = () => props.r;
  const rev = () => Math.max(1, r().kpi.revenue);
  const inTotal = () => Math.max(1, r().cash.totalIn + r().card.totalIn);
  // Доли выручки модулей (время, услуги, номера); продажи ядра — последними
  const parts = () =>
    screens().flatMap((x) => {
      const m = x.pult?.money?.(r(), hasModule(x.module as ModuleKey));
      return m ? [{ ...m, key: x.module }] : [];
    });
  return (
    <div>
      <div class={cn(big, 'text-money-in')}>
        <CountUp value={r().kpi.netProfit} />
      </div>
      <div class={cap}>чистая прибыль: выручка − расходы − {t().cost.toLowerCase()}</div>
      <div class={split}>
        <Index each={parts()}>{(p) => <i style={{ width: `${(p().value / rev()) * 100}%` }} class={p().color} />}</Index>
        <i style={{ width: `${(r().directions.barRevenue / rev()) * 100}%` }} class={SW.bar} />
      </div>
      <div class={splitLegend}>
        <Index each={parts().filter((p) => p.show)}>
          {(p) => (
            <span>
              <i class={p().color} />
              {p().label} <b>{formatNumber(p().value)}</b>
            </span>
          )}
        </Index>
        <span>
          <i class={SW.bar} />
          {t().sales} <b>{formatNumber(r().directions.barRevenue)}</b>
        </span>
      </div>
      <div class={split}>
        <i style={{ width: `${(r().cash.totalIn / inTotal()) * 100}%` }} class={SW.cash} />
        <i style={{ width: `${(r().card.totalIn / inTotal()) * 100}%` }} class={SW.card} />
      </div>
      <div class={splitLegend}>
        <span>
          <i class={SW.cash} />
          Наличные <b>{formatNumber(r().cash.totalIn)}</b>
        </span>
        <span>
          <i class={SW.card} />
          Карта <b>{formatNumber(r().card.totalIn)}</b>
        </span>
      </div>
      <div class={cn(lineStack, 'mt-3')}>
        <div {...lineRow()}>
          <span class={lineLabel}>Выручка</span>
          <span class={lineValue}>{formatUZS(r().kpi.revenue)}</span>
        </div>
        <Show when={r().directions.expenses > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>Расходы</span>
            <span class={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(r().directions.expenses)}</span>
          </div>
        </Show>
        <Show when={r().directions.cogs > 0}>
          <div {...lineRow()}>
            <span class={lineLabel}>{t().cost}</span>
            <span class={cn(lineValue, 'text-money-out print:text-black')}>−{formatUZS(r().directions.cogs)}</span>
          </div>
        </Show>
      </div>
    </div>
  );
}

/* ==================== Выручка по часам ==================== */

const ax = 'fill-faint text-[9px] font-bold';

/** «Выручка по часам» (как HourlyChart): столбики сегодня, пунктир — вчера */
export function HourlyChart(props: { today: Report['byHour']; yesterday: Report['byHour'] | null; hours: number[]; nowHour: number }) {
  const X0 = 40;
  const X1 = 316;
  const Y0 = 8;
  const Y1 = 110;
  const tv = () => {
    const t = new Map(props.today.map((h) => [h.hour, h.revenue]));
    return props.hours.map((h) => t.get(h) ?? 0);
  };
  const yv = () => {
    const y = new Map((props.yesterday ?? []).map((h) => [h.hour, h.revenue]));
    return props.hours.map((h) => y.get(h) ?? 0);
  };
  const max = () => Math.max(1, ...tv(), ...(props.yesterday ? yv() : [])) * 1.12;
  const bw = () => (X1 - X0) / Math.max(1, props.hours.length);
  const yy = (v: number) => Y1 - (v / max()) * (Y1 - Y0);
  // Без выручки (или пока она мала) округление даёт одинаковые отметки — оставляем только разные
  const ticks = () => [...new Set([0, max() / 2.24, max() / 1.12].map((v) => Math.round(v / 1000) * 1000))];
  const label = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')}м` : `${Math.round(v / 1000)}к`);
  const nowIdx = () => props.hours.indexOf(props.nowHour);
  return (
    <svg class="block h-auto w-full" viewBox="0 0 324 132" role="img" aria-label="Выручка по часам: сегодня и вчера">
      <For each={ticks()}>
        {(v) => (
          <g>
            <line class="stroke-border stroke-1" x1={X0} x2={X1} y1={yy(v)} y2={yy(v)} />
            <text class={ax} x={X0 - 6} y={yy(v) + 3} text-anchor="end">
              {label(v)}
            </text>
          </g>
        )}
      </For>
      <Index each={tv()}>
        {(v, i) => (
          <rect class={i === nowIdx() ? 'fill-primary' : 'fill-[rgba(79,140,255,0.55)]'} x={X0 + i * bw() + bw() * 0.18} y={yy(v())} width={bw() * 0.64} height={Math.max(0, Y1 - yy(v()))} rx={2.5}>
            <title>{`${String(props.hours[i]).padStart(2, '0')}:00 — ${formatUZS(v())}`}</title>
          </rect>
        )}
      </Index>
      <Index each={props.hours}>
        {(h, i) => (
          <Show when={i % Math.ceil(props.hours.length / 8) === 0}>
            <text class={ax} x={X0 + i * bw() + bw() / 2} y={Y1 + 14} text-anchor="middle">
              {h()}
            </text>
          </Show>
        )}
      </Index>
      <Show when={props.yesterday}>
        <path class="fill-none stroke-money-debt stroke-[1.6] [stroke-dasharray:3_3]" d={yv().map((v, i) => `${i ? 'L' : 'M'}${(X0 + i * bw() + bw() / 2).toFixed(1)} ${yy(v).toFixed(1)}`).join(' ')} />
        <Index each={yv()}>{(v, i) => <circle class="fill-money-debt" cx={X0 + i * bw() + bw() / 2} cy={yy(v())} r={2} />}</Index>
      </Show>
    </svg>
  );
}

/* ==================== Долги ==================== */

export interface CallRow {
  customerId: number;
  name: string;
  balance: number;
  overdueDays: number;
}

const tags = 'mt-1 flex flex-wrap gap-1.5';
const tag = 'rounded-[99px] bg-surface-2 px-[9px] py-1 text-[12px] font-bold text-muted-foreground no-underline';
const tagRed = 'bg-[var(--out-soft)] text-money-out';
const tagAmber = 'bg-[var(--debt-soft)] text-money-debt';

/** «Долги» (как DebtsPanel) */
export function DebtsPanel(props: { sm: Summary; calls: CallRow[] | null; canApprove: boolean }) {
  const d = () => props.sm.debts;
  return (
    <div>
      <div class={cn(big, 'text-money-debt')}>
        <CountUp value={d().total} />
      </div>
      <div class={cap}>должны клиенты, всего</div>
      <div class={tags}>
        <span class={tag}>
          {d().customers} {plural(d().customers, 'клиент', 'клиента', 'клиентов')}
        </span>
        <Show when={d().dueCount > 0}>
          <span class={cn(tag, tagRed)}>{d().dueCount} — пора напомнить</span>
        </Show>
        <Show when={props.canApprove && d().unapprovedCount > 0}>
          <span class={cn(tag, tagAmber)}>{d().unapprovedCount} ждут утверждения</span>
        </Show>
      </div>
      <Show when={props.calls && props.calls.length > 0}>
        <ul class="mt-2.5 flex list-none flex-col gap-1.5">
          <For each={props.calls!.slice(0, 3)}>
            {(c) => (
              <li class="flex items-center gap-2.5 rounded-md bg-surface-2 px-2.5 py-2">
                <Link to="/debtors" class="flex min-h-10 min-w-0 flex-1 flex-col justify-center text-inherit no-underline">
                  <b class="text-[14px]">{c.name}</b>
                  <span class="text-[12px] text-muted-foreground">{c.overdueDays > 0 ? `просрочка ${c.overdueDays} ${plural(c.overdueDays, 'день', 'дня', 'дней')}` : 'срок сегодня'}</span>
                </Link>
                <span class="font-extrabold text-money-debt tabular-nums">{formatNumber(c.balance)}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
}

/* ==================== Бар ==================== */

/** «Бар сегодня» (как BarToday): топ товаров и сколько на исходе */
export function BarToday(props: { top: Report['topProducts']; lowStock: number }) {
  const terms = useTerms();
  const max = () => Math.max(1, ...props.top.map((t) => t.revenue));
  return (
    <div>
      <Show
        when={props.top.length > 0}
        fallback={<div class={calm}>{terms().sales === 'Бар' ? 'Сегодня продаж бара ещё не было.' : 'Сегодня продаж ещё не было.'}</div>}
      >
        <ul class="flex list-none flex-col gap-2">
          <For each={props.top.slice(0, 5)}>
            {(t) => (
              <li class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 text-[13.5px]">
                <span>
                  {t.name} <small class="text-muted-foreground">· {t.qtyUnit === 1000 ? `${kgText(t.qty)} кг` : `${t.qty} шт.`}</small>
                </span>
                <span class="tabular-nums">{formatNumber(t.revenue)}</span>
                <span class="col-span-full h-1.5 overflow-hidden rounded-[99px] bg-surface-2">
                  <i class="block h-full rounded-[99px] bg-[linear-gradient(90deg,rgba(79,140,255,0.5),var(--accent))] [transition:width_0.8s]" style={{ width: `${(t.revenue / max()) * 100}%` }} />
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.lowStock > 0}>
        <div class={tags}>
          <Link to="/bar" class={cn(tag, tagAmber, 'inline-block py-3 lg:py-1')}>
            {props.lowStock} {plural(props.lowStock, 'товар', 'товара', 'товаров')} на исходе
          </Link>
        </div>
      </Show>
    </div>
  );
}
