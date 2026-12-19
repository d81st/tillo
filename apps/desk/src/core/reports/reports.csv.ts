import type { ReportScreen } from '../../shared/screens';
import type { CashLinesApi } from '../shift/shift.cashlines';
import type { Report } from './reports.types';

/** Отчёт без разметки: выгрузка CSV, ход выручки, классы показателей, цвета статей расходов — общие для React и Solid */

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
  bar: boolean;
  exp: boolean;
  sales: boolean;
  debts: boolean;
}

/** Выгрузка отчёта: колонки ядра и колонки включённых модулей */
export function exportCsv(r: Report, m: ReportModules, mods: ReportScreen[], cash: CashLinesApi) {
  type Col<T> = Array<[string, (x: T) => unknown]>;
  const csvOf = (k: 'debts' | 'days' | 'employees'): Col<never> => mods.flatMap((x) => x.csv?.[k] ?? []);
  const rows: unknown[][] = [['Отчёт', r.label], []];
  if (m.sales) {
    const lines = cash.visible(r.cash, r.card);
    rows.push(
      ['Показатель', 'Сумма, сум'],
      ['Выручка', r.kpi.revenue],
      ['Чистая прибыль', r.kpi.netProfit],
      ['Рентабельность, %', r.kpi.profitabilityPct],
      ['Чистые наличные', r.kpi.cashNet],
      ['Баланс по карте', r.kpi.cardNet],
      [],
      ['Наличные', ...lines.map((l) => l.shiftLabel ?? l.label), 'Погашения долгов', 'Возвраты', 'Итого приход', 'Расходы', 'Чистая касса'],
      ...([['', r.cash], ['Карта', r.card]] as const).map(([name, ch]) => [name, ...lines.map((l) => cash.value(ch, l)), ch.debtRepayments, ch.refunds, ch.totalIn, ch.expenses, ch.net]),
      [],
    );
  }
  if (m.debts) {
    const cols: Array<[string, (r: Report) => unknown]> = [
      ['Выдано', (x) => x.debts.issued],
      ...(csvOf('debts') as Col<Report>),
      ...(m.bar ? ([['Из бара', (x) => x.debts.issuedFromBar]] as Array<[string, (r: Report) => unknown]>) : []),
      ['Погашено', (x) => x.debts.repaid],
      ['Наличными', (x) => x.debts.repaidCash],
      ['Картой', (x) => x.debts.repaidCard],
      ['Ждёт утверждения', (x) => x.debts.repaidPending + x.debts.repaidDisputed],
      ['Списано', (x) => x.debts.writtenOff],
      ['Всего непогашено', (x) => x.debts.outstandingTotal],
    ];
    rows.push(['Долги', ...cols.map((c) => c[0])], ['', ...cols.map((c) => c[1](r))]);
  }
  if (m.sales) {
    const days = csvOf('days') as Col<Report['days'][number]>;
    rows.push([], ['День', ...days.map((c) => c[0]), 'Бар', 'Скидки', 'Итого'], ...r.days.map((d) => [d.day, ...days.map((c) => c[1](d)), d.barRevenue, d.discounts, d.totalRevenue]));
  }
  for (const x of mods) if (x.csv?.rows) rows.push(...x.csv.rows(r));
  if (m.sales) {
    const emp = csvOf('employees') as Col<Report['byEmployee'][number]>;
    rows.push([], ['Сотрудник', ...emp.map((c) => c[0]), 'Продаж', 'Выручка', 'Средний чек', 'Скидки', 'Недостача'], ...r.byEmployee.map((e) => [e.name, ...emp.map((c) => c[1](e)), e.sales, e.revenue, e.avgCheck, e.discounts, e.shortage]));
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
