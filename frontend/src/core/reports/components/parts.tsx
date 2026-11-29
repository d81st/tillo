import { useState, type ReactNode } from 'react';
import { EXPENSE_LABELS, formatDateTime, formatUZS } from '../../../shared/format';
import { Icon, type IconName } from '../../../shared/icons';
import { Money, fieldMsg, lineLabel, lineRow, lineValue } from '../../../shared/ui';
import type { DetailRow, Report } from '../reports.types';
import type { ExpenseCategory } from '../../../shared/types';
import { cn } from '@/lib/utils';
import * as reportsApi from '../reports.api';

/** Строка отчёта, которая раскрывается до операций, из которых состоит сумма */
export function XLine({
  label,
  value,
  tone,
  query,
  details,
  sub,
  icon,
}: {
  label: ReactNode;
  value: number;
  tone?: 'in' | 'out' | 'debt' | 'card';
  query: string;
  details?: string;
  sub?: boolean;
  icon?: IconName;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<DetailRow[] | null>(null);
  const [err, setErr] = useState('');
  const canOpen = !!details && value !== 0;
  return (
    <>
      <button
        type="button"
        {...lineRow(sub ? 'sub' : undefined, 'w-full text-left active:bg-surface-2')}
        disabled={!canOpen}
        onClick={async () => {
          if (!canOpen) return;
          setOpen(!open);
          if (!rows) {
            try {
              setRows(await reportsApi.loadReportDetails<DetailRow[]>(query, details));
            } catch (e) {
              setErr(e instanceof Error ? e.message : 'Ошибка');
            }
          }
        }}
      >
        <span className={lineLabel}>
          {icon && <Icon name={icon} size={16} />}
          {label}
        </span>
        <span className={lineValue}>
          <Money value={value} tone={tone} />
        </span>
        {canOpen ? <Icon name="chevronRight" size={16} className={cn('text-faint [transition:transform_0.15s]', open && '[transform:rotate(90deg)]')} /> : <span style={{ width: 16 }} />}
      </button>
      {open && (
        <div className="mt-1 mb-2 rounded-md bg-surface-2 px-3 py-1">
          {err && <div className={fieldMsg}>{err}</div>}
          {!rows && !err && <div className="text-muted-foreground" style={{ padding: 8 }}>Загрузка…</div>}
          {rows?.length === 0 && <div className="text-muted-foreground" style={{ padding: 8 }}>Операций нет</div>}
          {rows?.map((r) => (
            <div className="flex gap-2.5 border-b border-border py-2 text-[14px] last:border-b-0" key={`${r.id}-${r.at}`}>
              <div className="min-w-0 flex-1">
                <div className="[overflow-wrap:anywhere]">{r.title}</div>
                <div className="text-[12px] text-muted-foreground">{formatDateTime(r.at)} · {r.subtitle}</div>
              </div>
              <Money value={r.amount} tone="auto" />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function csvCell(v: unknown): string {
  let s = String(v ?? '');
  // Защита от формул в Excel: текст, начинающийся с = + - @, превращаем в обычную строку
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const metric = 'rounded-md bg-surface-2 px-3 py-2.5';
export const metricLabel = 'text-[12px] text-muted-foreground';
export const metricValue = 'font-mono text-[17px] font-bold tracking-[-0.01em] tabular-nums';

/** Ход выручки внутри периода: по дням, а за один день — по часам */
export function trend(r: Report): number[] {
  if (r.days.length > 1) return r.days.map((d) => d.totalRevenue);
  const byHour = new Map(r.byHour.map((h) => [h.hour, h.revenue]));
  const hours = [...byHour.keys()].sort((a, b) => a - b);
  if (hours.length < 2) return [];
  const out: number[] = [];
  for (let h = hours[0]; h <= hours[hours.length - 1]; h++) out.push(byHour.get(h) ?? 0);
  return out;
}

/** Что показывать в отчёте: только разделы включённых модулей */
export interface ReportModules {
  st: boolean;
  bar: boolean;
  exp: boolean;
  sales: boolean;
  debts: boolean;
}

export function exportCsv(r: Report, m: ReportModules) {
  const rows: unknown[][] = [['Отчёт', r.label], []];
  if (m.sales) {
    rows.push(
      ['Показатель', 'Сумма, сум'],
      ['Выручка', r.kpi.revenue],
      ['Чистая прибыль', r.kpi.netProfit],
      ['Рентабельность, %', r.kpi.profitabilityPct],
      ['Чистые наличные', r.kpi.cashNet],
      ['Баланс по карте', r.kpi.cardNet],
      [],
      ['Наличные', 'Сессии', 'Бар', 'Номера', 'Предоплата', 'Турниры', 'Погашения долгов', 'Возвраты', 'Итого приход', 'Расходы', 'Чистая касса'],
      ['', r.cash.sessions, r.cash.bar, r.cash.rooms ?? 0, r.cash.prepaid ?? 0, r.cash.tournaments ?? 0, r.cash.debtRepayments, r.cash.refunds, r.cash.totalIn, r.cash.expenses, r.cash.net],
      ['Карта', r.card.sessions, r.card.bar, r.card.rooms ?? 0, r.card.prepaid ?? 0, r.card.tournaments ?? 0, r.card.debtRepayments, r.card.refunds, r.card.totalIn, r.card.expenses, r.card.net],
      [],
    );
  }
  const debtCols: Array<[string, number, boolean]> = [
    ['Выдано', r.debts.issued, true],
    ['Из сессий', r.debts.issuedFromSessions, m.st],
    ['Из бара', r.debts.issuedFromBar, m.bar],
    ['Погашено', r.debts.repaid, true],
    ['Наличными', r.debts.repaidCash, true],
    ['Картой', r.debts.repaidCard, true],
    ['Ждёт утверждения', r.debts.repaidPending + r.debts.repaidDisputed, true],
    ['Списано', r.debts.writtenOff, true],
    ['Всего непогашено', r.debts.outstandingTotal, true],
  ];
  if (m.debts) {
    const shown = debtCols.filter((c) => c[2]);
    rows.push(['Долги', ...shown.map((c) => c[0])], ['', ...shown.map((c) => c[1])]);
  }
  if (m.sales) {
    rows.push([], ['День', 'Сессий', 'Минут', 'Время', 'Бар', 'Скидки', 'Итого'], ...r.days.map((d) => [d.day, d.sessionsCount, d.totalMinutes, d.revenue, d.barRevenue, d.discounts, d.totalRevenue]));
  }
  if (m.st) rows.push([], ['Точка', 'Зона', 'Сессий', 'Минут', 'Выручка'], ...r.byStation.map((x) => [x.name, x.zone, x.sessionsCount, x.totalMinutes, x.revenue]));
  if (m.sales) {
    rows.push([], ['Сотрудник', 'Сессий', 'Продаж', 'Выручка', 'Средний чек', 'Скидки', 'Недостача'], ...r.byEmployee.map((e) => [e.name, e.sessions, e.sales, e.revenue, e.avgCheck, e.discounts, e.shortage]));
  }
  const csv = '﻿' + rows.map((row) => row.map(csvCell).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `otchet-${r.label.replace(/[^\d-]+/g, '_')}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const EXPENSE_COLORS: Record<string, string> = { purchase: 'var(--card)', salary: 'var(--pause, #a28dff)', rent: 'var(--debt)', utilities: 'var(--in)', other: 'var(--muted)', prize: 'var(--accent, #f5b942)' };

/** Короткая сумма для центра кольца: «850 тыс», «1,2 млн» */
export const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '').replace('.', ',')} млн` : n >= 1e4 ? `${Math.round(n / 1000)} тыс` : String(Math.round(n));

/** Кольцо расходов по статьям: доля каждой статьи и сумма в центре */
export function ExpenseDonut({ rows }: { rows: Report['expensesByCategory'] }) {
  const total = rows.reduce((s, e) => s + e.total, 0);
  const R = 42;
  const C = 2 * Math.PI * R;
  let off = 0;
  return (
    <div className="flex flex-wrap items-center gap-5 max-[421px]:justify-center">
      <svg className="size-[148px] flex-none [transform:rotate(-90deg)]" viewBox="0 0 100 100" role="img" aria-label={`Расходы: ${formatUZS(total)}`}>
        <circle cx="50" cy="50" r={R} className="fill-none stroke-surface-2 [stroke-width:12]" />
        {total > 0 &&
          rows.map((e) => {
            const len = (e.total / total) * C;
            const seg = (
              <circle
                key={e.category}
                cx="50"
                cy="50"
                r={R}
                className="fill-none [stroke-width:12] transition-[stroke-dasharray] duration-600 ease-[var(--ease,ease)]"
                style={{ stroke: EXPENSE_COLORS[e.category] ?? 'var(--muted)' }}
                strokeDasharray={`${Math.max(0, len - 1)} ${C}`}
                strokeDashoffset={-off}
              />
            );
            off += len;
            return seg;
          })}
        <text x="50" y="50" className="[transform:rotate(90deg)] [transform-origin:50px_50px] [text-anchor:middle] fill-foreground font-mono text-[13px] font-bold">{compact(total)}</text>
        <text x="50" y="62" className="[transform:rotate(90deg)] [transform-origin:50px_50px] [text-anchor:middle] fill-muted-foreground text-[8px]">расходы</text>
      </svg>
      <ul className="m-0 flex min-w-0 max-w-[520px] flex-[1_1_220px] list-none flex-col gap-2 p-0">
        {rows.map((e) => (
          <li key={e.category} className="flex items-center gap-2 text-[14px]">
            <i className="size-2.5 flex-none rounded-[3px]" style={{ background: EXPENSE_COLORS[e.category] ?? 'var(--muted)' }} />
            <span className="min-w-0 flex-1">{EXPENSE_LABELS[e.category as ExpenseCategory] ?? e.category}</span>
            <b className="min-w-9 text-right tabular-nums">{total ? Math.round((e.total / total) * 100) : 0}%</b>
            <span className="text-muted-foreground tabular-nums min-w-24 whitespace-nowrap text-right text-[13px] max-[421px]:min-w-0">{formatUZS(e.total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
