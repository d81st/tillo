import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { addDays, formatUZS, isoDate, todayISO } from '../../../shared/format';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import type { Report } from '../reports.types';
import { DeltaPill } from './KpiCard.solid';
import { pctChange } from './kpi.classes';

/** Столбчатый график выручки по дням (SVG, без библиотек); подписи — числа месяца (как RevenueChart.tsx) */
export function RevenueChart(props: { days: Array<{ day: string; totalRevenue: number }> }) {
  const max = () => Math.max(...props.days.map((d) => d.totalRevenue), 1);
  const barW = () => (props.days.length > 20 ? 16 : 26);
  const gap = 6;
  const chartH = 150;
  const labelH = 20;
  const width = () => Math.max(props.days.length * (barW() + gap) + gap, 280);
  const short = (v: number) => (v >= 1_000_000 ? (v / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'М' : v >= 1000 ? Math.round(v / 1000) + 'к' : String(v));
  return (
    <div class="overflow-x-auto [-webkit-overflow-scrolling:touch]">
      <svg width={width()} height={chartH + labelH} viewBox={`0 0 ${width()} ${chartH + labelH}`} role="img" aria-label="Выручка по дням">
        <For each={props.days}>
          {(d, i) => {
            const h = () => Math.round((Math.max(d.totalRevenue, 0) / max()) * (chartH - 26));
            const x = () => gap + i() * (barW() + gap);
            const zero = () => d.totalRevenue <= 0;
            return (
              <g>
                <title>{`${d.day}: ${formatUZS(d.totalRevenue)}`}</title>
                <rect x={x()} y={zero() ? chartH - 2 : chartH - h()} width={barW()} height={zero() ? 2 : h()} rx={4} fill={zero() ? 'var(--surface-3)' : 'var(--accent)'} />
                <Show when={!zero() && barW() >= 20}>
                  <text x={x() + barW() / 2} y={chartH - h() - 5} text-anchor="middle" font-size="10" fill="var(--muted)">
                    {short(d.totalRevenue)}
                  </text>
                </Show>
                <text x={x() + barW() / 2} y={chartH + 14} text-anchor="middle" font-size="10" fill="var(--muted)">
                  {d.day.slice(8, 10)}
                </text>
              </g>
            );
          }}
        </For>
      </svg>
    </div>
  );
}

/** Загрузка по часам: какие часы самые прибыльные */
export function HourHeat(props: { hours: Array<{ hour: number; revenue: number; sessions: number }> }) {
  const max = () => Math.max(...props.hours.map((h) => h.revenue), 1);
  return (
    <div class="grid grid-cols-12 gap-1 min-[700px]:grid-cols-24">
      <For each={props.hours}>
        {(h) => {
          const k = () => h.revenue / max();
          return (
            <div
              class="grid aspect-square place-items-center rounded-[6px] bg-surface-3 text-[10px] text-muted-foreground"
              title={`${String(h.hour).padStart(2, '0')}:00 — ${formatUZS(h.revenue)}, ${h.sessions} сесс.`}
              style={{ background: h.revenue > 0 ? `color-mix(in srgb, var(--accent) ${Math.round(15 + k() * 85)}%, transparent)` : undefined, color: k() > 0.55 ? '#fff' : undefined }}
            >
              {h.hour}
            </div>
          );
        }}
      </For>
    </div>
  );
}

type Hist = NonNullable<Report['history']>[number];

const DAY = 86_400_000;
const daysOf = (h: Hist) => Math.max(1, Math.round((new Date(h.to).getTime() - new Date(h.from).getTime()) / DAY));
/** Последний день периода (to — граница «до», не включительно) */
const lastDay = (h: Hist) => isoDate(new Date(new Date(h.to).getTime() - 1));
const firstDay = (h: Hist) => isoDate(new Date(h.from));
const shortDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** Подпись столбика: «Сегодня», «Вчера», «пн 27»; неделя — «21.10–27.10»; месяц — «окт» */
function labelOf(h: Hist): { short: string; long: string } {
  const days = daysOf(h);
  const day = lastDay(h);
  if (days === 1) {
    const t = todayISO();
    if (day === t) return { short: 'Сег.', long: 'Сегодня' };
    if (day === addDays(t, -1)) return { short: 'Вчера', long: 'Вчера' };
    if (day === addDays(t, -2)) {
      const d2 = new Date(`${day}T12:00:00`);
      return { short: `${d2.toLocaleDateString('ru-RU', { weekday: 'short' })} ${d2.getDate()}`, long: 'Позавчера' };
    }
    const d = new Date(`${day}T12:00:00`);
    const wd = d.toLocaleDateString('ru-RU', { weekday: 'short' });
    return { short: `${wd} ${d.getDate()}`, long: d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }) };
  }
  const from = firstDay(h);
  if (days >= 28 && from.endsWith('-01')) {
    const d = new Date(`${from}T12:00:00`);
    return { short: d.toLocaleDateString('ru-RU', { month: 'short' }).replace('.', ''), long: d.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }) };
  }
  return { short: `${shortDate(from)}–${shortDate(day)}`, long: `${shortDate(from)} — ${shortDate(day)}` };
}

const unitWord = (days: number) => (days === 1 ? 'по дням' : days <= 7 ? 'по неделям' : 'по месяцам');

/**
 * «Как идёт торговля» (как PeriodCompare.tsx): текущий период и несколько прошлых таких же — столбиками. Текущий ярче;
 * нажатие или наведение на столбик показывает его выручку и разницу с текущим. Столбики — по месту (Index): живое
 * обновление отчёта меняет высоту, а не пересоздаёт кнопки.
 */
export function PeriodCompare(props: { history: NonNullable<Report['history']> }) {
  const cur = () => props.history[props.history.length - 1];
  const [selRaw, setSel] = createSignal(props.history.length - 1);
  // Сменился период (дни → недели) — выбранный столбик мог исчезнуть
  const sel = () => Math.min(selRaw(), props.history.length - 1);
  const max = () => Math.max(1, ...props.history.map((h) => h.revenue));
  const picked = () => props.history[sel()];
  const days = () => daysOf(cur());
  // Три последних периода строкой: сегодня / вчера / позавчера (или недели, месяцы)
  const recent = createMemo(() => props.history.slice(-3).reverse());
  const isCur = (i: number) => i === props.history.length - 1;
  return (
    <Card>
      <CardTitle>
        <Icon name="chart" size={20} /> Сравнение {unitWord(days())}
      </CardTitle>
      <div class="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span class="text-[14px] text-muted-foreground">{labelOf(picked()).long}</span>
        <span class="flex items-center gap-2">
          <b class="font-mono text-[20px] tabular-nums">{formatUZS(picked().revenue)}</b>
          <Show when={sel() !== props.history.length - 1}>
            <DeltaPill pct={pctChange(cur().revenue, picked().revenue)} />
          </Show>
        </span>
      </div>

      {/* Столбики: один ряд значений (выручка), текущий — основным цветом, прошлые — светлее */}
      <div class="flex h-[150px] items-end gap-1.5 border-b border-border pb-px" role="list" aria-label="Выручка по периодам">
        <For each={props.history}>
          {(h, i) => (
            <button
              type="button"
              role="listitem"
              onClick={() => setSel(i())}
              onMouseEnter={() => setSel(i())}
              onFocus={() => setSel(i())}
              aria-label={`${labelOf(h).long}: ${formatUZS(h.revenue)}`}
              aria-pressed={sel() === i()}
              class="group flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            >
              <span
                class={cn(
                  'w-full max-w-[44px] rounded-t-[4px] [transition:height_0.3s_var(--ease),opacity_0.15s]',
                  isCur(i()) ? 'bg-primary' : 'bg-primary opacity-35 group-hover:opacity-55',
                  sel() === i() && !isCur(i()) && 'opacity-60',
                )}
                style={{ height: `${Math.max(2, (h.revenue / max()) * 100)}%` }}
              />
            </button>
          )}
        </For>
      </div>
      <div class="mt-1.5 flex gap-1.5">
        <For each={props.history}>{(h, i) => <span class={cn('min-w-0 flex-1 truncate text-center text-[11.5px]', isCur(i()) ? 'font-bold text-foreground' : 'text-muted-foreground')}>{labelOf(h).short}</span>}</For>
      </div>

      {/* Коротко: текущий и два прошлых периода, у прошлых — насколько сейчас больше или меньше */}
      <div class="mt-3 grid gap-2 min-[700px]:grid-cols-3">
        <For each={recent()}>
          {(h, i) => (
            <div class={cn('flex min-w-0 items-center justify-between gap-2 rounded-md px-3 py-2 min-[700px]:flex-col min-[700px]:items-start min-[700px]:justify-start', i() === 0 ? 'bg-[var(--accent-soft)]' : 'bg-surface-2')}>
              <div class="min-w-0">
                <div class="truncate text-[12.5px] text-muted-foreground">{labelOf(h).long}</div>
                <div class="text-[12px] text-muted-foreground">{h.checks} чек.</div>
              </div>
              <div class="flex shrink-0 items-center gap-1.5 min-[700px]:w-full min-[700px]:justify-between">
                <b class="font-mono text-[15px] tabular-nums">{formatUZS(h.revenue)}</b>
                <Show when={i() > 0}>
                  <DeltaPill pct={pctChange(cur().revenue, h.revenue)} />
                </Show>
              </div>
            </div>
          )}
        </For>
      </div>
    </Card>
  );
}
