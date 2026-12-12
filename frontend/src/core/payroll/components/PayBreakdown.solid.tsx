/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { formatDateTime, formatUZS, plural } from '../../../shared/format';
import { IconButton, kvGrid } from '../../../solid/shared/ui';
import { cn } from '@/lib/utils';
import type { PayrollEntry, PayrollRow } from '../payroll.types';
import { ENTRY_LABEL } from '../payroll.format';

/** Из чего сложилась зарплата (как PayBreakdown.tsx): оклад, смены, процент, премии и штрафы — и что уже выдано */
export function PayBreakdown(props: { r: PayrollRow }) {
  const r = () => props.r;
  return (
    <dl class={cn(kvGrid, 'text-[14px]')}>
      <dt>Оклад{!r().isActive && r().monthly ? ' (отключён — не начисляется)' : ''}</dt>
      <dd>{formatUZS(r().isActive ? r().monthly : 0)}</dd>
      <dt>
        Смены: {r().shifts} × {formatUZS(r().perShift)}
      </dt>
      <dd>{formatUZS(r().shiftsPay)}</dd>
      <Show when={r().commission > 0 || r().visits > 0}>
        <dt>
          Процент мастера ({r().visits} {plural(r().visits, 'визит', 'визита', 'визитов')})
        </dt>
        <dd>{formatUZS(r().commission)}</dd>
      </Show>
      <Show when={r().bonus > 0}>
        <dt>Премии</dt>
        <dd class="text-money-in">+{formatUZS(r().bonus)}</dd>
      </Show>
      <Show when={r().penalty > 0}>
        <dt>Штрафы</dt>
        <dd class="text-money-out">−{formatUZS(r().penalty)}</dd>
      </Show>
      <dt class="font-semibold text-foreground!">Начислено</dt>
      <dd class="font-semibold">{formatUZS(r().accrued)}</dd>
      <Show when={r().advance > 0}>
        <dt>Авансы</dt>
        <dd>−{formatUZS(r().advance)}</dd>
      </Show>
      <Show when={r().payout > 0}>
        <dt>Выплачено</dt>
        <dd>−{formatUZS(r().payout)}</dd>
      </Show>
      <dt class="font-semibold text-foreground!">{r().due < 0 ? 'Переплата' : 'К выплате'}</dt>
      <dd class={cn('font-bold', r().due > 0 ? 'text-money-debt' : r().due < 0 ? 'text-money-out' : 'text-money-in')}>{formatUZS(Math.abs(r().due))}</dd>
    </dl>
  );
}

/** История записей месяца (как EntryList в PayBreakdown.tsx): отменённые — зачёркнуты */
export function EntryList(props: { entries: PayrollEntry[]; onVoid?: (e: PayrollEntry) => void }) {
  return (
    <Show when={props.entries.length} fallback={<div class="text-[13px] text-muted-foreground">Записей за месяц нет</div>}>
      <div class="flex flex-col divide-y divide-border rounded-md border border-border">
        <For each={props.entries}>
          {(e) => (
            <div class={cn('flex items-center gap-3 px-3 py-2 text-[14px]', e.voidedAt && 'opacity-55')}>
              <div class="min-w-0 flex-1">
                <span class={cn('font-semibold', e.voidedAt && 'line-through')}>
                  {ENTRY_LABEL[e.kind]}
                  {e.method ? ` · ${e.method === 'cash' ? 'наличные из кассы' : 'перевод'}` : ''}
                </span>
                <small class="block text-[12.5px] text-muted-foreground">
                  {formatDateTime(e.createdAt)}
                  {e.createdBy ? ` · ${e.createdBy}` : ''}
                  {e.note ? ` · ${e.note}` : ''}
                  {e.voidedAt ? ` · отменено ${formatDateTime(e.voidedAt)}` : ''}
                </small>
              </div>
              <b class={cn('tabular-nums', e.kind === 'penalty' ? 'text-money-out' : e.kind === 'bonus' ? 'text-money-in' : '')}>
                {e.kind === 'penalty' ? '−' : e.kind === 'bonus' ? '+' : ''}
                {formatUZS(e.amount)}
              </b>
              <Show when={props.onVoid && !e.voidedAt}>
                <IconButton icon="undo" label={`Отменить: ${ENTRY_LABEL[e.kind].toLowerCase()} ${formatUZS(e.amount)}`} onClick={() => props.onVoid!(e)} />
              </Show>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}
