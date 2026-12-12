/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { EXPENSE_LABELS, formatDateTime, formatUZS } from '../../../shared/format';
import type { IconName } from '../../../shared/icon-paths';
import type { ExpenseCategory } from '../../../shared/types';
import { Icon } from '../../../solid/shared/icons.solid';
import { Money, fieldMsg, lineLabel, lineRow, lineValue } from '../../../solid/shared/ui';
import { compact, EXPENSE_COLORS } from '../reports.csv';
import type { DetailRow, Report } from '../reports.types';
import * as reportsApi from '../reports.api';

/** Строка отчёта, которая раскрывается до операций, из которых состоит сумма (как XLine в parts.tsx) */
export function XLine(props: { label: JSX.Element; value: number; tone?: 'in' | 'out' | 'debt' | 'card'; query: string; details?: string; sub?: boolean; icon?: IconName }) {
  const [open, setOpen] = createSignal(false);
  const [rows, setRows] = createSignal<DetailRow[] | null>(null);
  const [err, setErr] = createSignal('');
  const canOpen = () => !!props.details && props.value !== 0;
  const load = async () => {
    setErr('');
    try {
      setRows(await reportsApi.loadReportDetails<DetailRow[]>(props.query, props.details));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Ошибка');
    }
  };
  // Сменился период, строка или её сумма (живые данные: новая продажа): старые операции не показываем. Раскрыта — перечитать сразу, свёрнута —
  // при следующем раскрытии (у React в раскрытой строке оставались операции прошлого периода)
  createEffect(
    on(
      () => `${props.query}&${props.details}=${props.value}`,
      () => {
        setRows(null);
        if (open()) void load();
      },
      { defer: true },
    ),
  );
  return (
    <>
      <button
        type="button"
        {...lineRow(props.sub ? 'sub' : undefined, 'w-full text-left active:bg-surface-2')}
        disabled={!canOpen()}
        onClick={async () => {
          if (!canOpen()) return;
          setOpen(!open());
          if (!rows()) await load();
        }}
      >
        <span class={lineLabel}>
          <Show when={props.icon}>
            <Icon name={props.icon!} size={16} />
          </Show>
          {props.label}
        </span>
        <span class={lineValue}>
          <Money value={props.value} tone={props.tone} />
        </span>
        <Show when={canOpen()} fallback={<span style={{ width: '16px' }} />}>
          <Icon name="chevronRight" size={16} class={cn('text-faint [transition:transform_0.15s]', open() && '[transform:rotate(90deg)]')} />
        </Show>
      </button>
      <Show when={open()}>
        <div class="mt-1 mb-2 rounded-md bg-surface-2 px-3 py-1">
          <Show when={err()}>
            <div class={fieldMsg}>{err()}</div>
          </Show>
          <Show when={!rows() && !err()}>
            <div class="text-muted-foreground" style={{ padding: '8px' }}>
              Загрузка…
            </div>
          </Show>
          <Show when={rows()?.length === 0}>
            <div class="text-muted-foreground" style={{ padding: '8px' }}>
              Операций нет
            </div>
          </Show>
          <For each={rows() ?? []}>
            {(r) => (
              <div class="flex gap-2.5 border-b border-border py-2 text-[14px] last:border-b-0">
                <div class="min-w-0 flex-1">
                  <div class="[overflow-wrap:anywhere]">{r.title}</div>
                  <div class="text-[12px] text-muted-foreground">
                    {formatDateTime(r.at)} · {r.subtitle}
                  </div>
                </div>
                <Money value={r.amount} tone="auto" />
              </div>
            )}
          </For>
        </div>
      </Show>
    </>
  );
}

/** Кольцо расходов по статьям: доля каждой статьи и сумма в центре */
export function ExpenseDonut(props: { rows: Report['expensesByCategory'] }) {
  const total = () => props.rows.reduce((s, e) => s + e.total, 0);
  const R = 42;
  const C = 2 * Math.PI * R;
  const segs = () => {
    let off = 0;
    return props.rows.map((e) => {
      const len = (e.total / total()) * C;
      const seg = { category: e.category, len, off };
      off += len;
      return seg;
    });
  };
  return (
    <div class="flex flex-wrap items-center gap-5 max-[421px]:justify-center">
      <svg class="size-[148px] flex-none [transform:rotate(-90deg)]" viewBox="0 0 100 100" role="img" aria-label={`Расходы: ${formatUZS(total())}`}>
        <circle cx="50" cy="50" r={R} class="fill-none stroke-surface-2 [stroke-width:12]" />
        <Show when={total() > 0}>
          <For each={segs()}>
            {(e) => (
              <circle
                cx="50"
                cy="50"
                r={R}
                class="fill-none [stroke-width:12] transition-[stroke-dasharray] duration-600 ease-[var(--ease,ease)]"
                style={{ stroke: EXPENSE_COLORS[e.category] ?? 'var(--muted)' }}
                stroke-dasharray={`${Math.max(0, e.len - 1)} ${C}`}
                stroke-dashoffset={-e.off}
              />
            )}
          </For>
        </Show>
        <text x="50" y="50" class="[transform:rotate(90deg)] [transform-origin:50px_50px] [text-anchor:middle] fill-foreground font-mono text-[13px] font-bold">
          {compact(total())}
        </text>
        <text x="50" y="62" class="[transform:rotate(90deg)] [transform-origin:50px_50px] [text-anchor:middle] fill-muted-foreground text-[8px]">
          расходы
        </text>
      </svg>
      <ul class="m-0 flex min-w-0 max-w-[520px] flex-[1_1_220px] list-none flex-col gap-2 p-0">
        <For each={props.rows}>
          {(e) => (
            <li class="flex items-center gap-2 text-[14px]">
              <i class="size-2.5 flex-none rounded-[3px]" style={{ background: EXPENSE_COLORS[e.category] ?? 'var(--muted)' }} />
              <span class="min-w-0 flex-1">{EXPENSE_LABELS[e.category as ExpenseCategory] ?? e.category}</span>
              <b class="min-w-9 text-right tabular-nums">{total() ? Math.round((e.total / total()) * 100) : 0}%</b>
              <span class="text-muted-foreground tabular-nums min-w-24 whitespace-nowrap text-right text-[13px] max-[421px]:min-w-0">{formatUZS(e.total)}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
