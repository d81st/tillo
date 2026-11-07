import { useState } from 'react';
import { formatUZS, isoDate, todayISO, addDays } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import type { Report } from '../../../shared/types';
import { cn } from '@/lib/utils';
import { Card, CardTitle } from '@/components/ui/card';
import { DeltaPill, pctChange } from './KpiCard';

type Hist = NonNullable<Report['history']>[number];

const DAY = 86_400_000;
const daysOf = (h: Hist) => Math.max(1, Math.round((new Date(h.to).getTime() - new Date(h.from).getTime()) / DAY));
/** Последний день периода (to — граница «до», не включительно) */
const lastDay = (h: Hist) => isoDate(new Date(new Date(h.to).getTime() - 1));
const firstDay = (h: Hist) => isoDate(new Date(h.from));
const short = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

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
  return { short: `${short(from)}–${short(day)}`, long: `${short(from)} — ${short(day)}` };
}

const unitWord = (days: number) => (days === 1 ? 'по дням' : days <= 7 ? 'по неделям' : 'по месяцам');

/**
 * «Как идёт торговля»: текущий период и несколько прошлых таких же — столбиками.
 * Текущий столбик ярче. Нажатие на столбик показывает его выручку и разницу с текущим.
 */
export default function PeriodCompare({ history }: { history: NonNullable<Report['history']> }) {
  const cur = history[history.length - 1];
  const [selRaw, setSel] = useState(history.length - 1);
  // Сменился период (дни → недели) — выбранный столбик мог исчезнуть
  const sel = Math.min(selRaw, history.length - 1);
  const max = Math.max(1, ...history.map((h) => h.revenue));
  const picked = history[sel];
  const days = daysOf(cur);
  // Три последних периода строкой: сегодня / вчера / позавчера (или недели, месяцы)
  const recent = history.slice(-3).reverse();

  return (
    <Card>
      <CardTitle>
        <Icon name="chart" size={20} /> Сравнение {unitWord(days)}
      </CardTitle>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[14px] text-muted-foreground">{labelOf(picked).long}</span>
        <span className="flex items-center gap-2">
          <b className="font-mono text-[20px] tabular-nums">{formatUZS(picked.revenue)}</b>
          {sel !== history.length - 1 && <DeltaPill pct={pctChange(cur.revenue, picked.revenue)} />}
        </span>
      </div>

      {/* Столбики: один ряд значений (выручка), текущий — основным цветом, прошлые — светлее */}
      <div className="flex h-[150px] items-end gap-1.5 border-b border-border pb-px" role="list" aria-label="Выручка по периодам">
        {history.map((h, i) => {
          const isCur = i === history.length - 1;
          const hPct = Math.max(2, (h.revenue / max) * 100);
          const l = labelOf(h);
          return (
            <button
              key={h.from}
              type="button"
              role="listitem"
              onClick={() => setSel(i)}
              onMouseEnter={() => setSel(i)}
              onFocus={() => setSel(i)}
              aria-label={`${l.long}: ${formatUZS(h.revenue)}`}
              aria-pressed={sel === i}
              className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            >
              <span
                className={cn(
                  'w-full max-w-[44px] rounded-t-[4px] [transition:height_0.3s_var(--ease),opacity_0.15s]',
                  isCur ? 'bg-primary' : 'bg-primary opacity-35 group-hover:opacity-55',
                  sel === i && !isCur && 'opacity-60',
                )}
                style={{ height: `${hPct}%` }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {history.map((h, i) => (
          <span key={h.from} className={cn('min-w-0 flex-1 truncate text-center text-[11.5px]', i === history.length - 1 ? 'font-bold text-foreground' : 'text-muted-foreground')}>
            {labelOf(h).short}
          </span>
        ))}
      </div>

      {/* Коротко: текущий и два прошлых периода, у прошлых — насколько сейчас больше или меньше */}
      <div className="mt-3 grid gap-2 min-[700px]:grid-cols-3">
        {recent.map((h, i) => (
          <div
            key={h.from}
            className={cn(
              'flex min-w-0 items-center justify-between gap-2 rounded-md px-3 py-2 min-[700px]:flex-col min-[700px]:items-start min-[700px]:justify-start',
              i === 0 ? 'bg-[var(--accent-soft)]' : 'bg-surface-2',
            )}
          >
            <div className="min-w-0">
              <div className="truncate text-[12.5px] text-muted-foreground">{labelOf(h).long}</div>
              <div className="text-[12px] text-muted-foreground">{h.checks} чек.</div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 min-[700px]:w-full min-[700px]:justify-between">
              <b className="font-mono text-[15px] tabular-nums">{formatUZS(h.revenue)}</b>
              {i > 0 && <DeltaPill pct={pctChange(cur.revenue, h.revenue)} />}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
