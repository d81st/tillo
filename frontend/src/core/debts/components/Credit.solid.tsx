/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDate, formatUZS, TRUST_LABELS } from '../../../shared/format';
import type { TrustStatus } from '../../../shared/types';
import { Icon } from '../../../solid/shared/icons.solid';
import { Alert, Progress } from '../../../solid/components/ui/parts.solid';
import { lineLabel, lineRow, lineStack, lineValue } from '../../../solid/shared/ui';
import type { CreditHistory } from '../../customers/customers.types';
import { TRUST_ORDER, trustVars } from '../debts.trust';

/** Сколько из лимита уже занято: полоса зелёная → янтарная (80%) → красная (лимит исчерпан) */
export function LimitBar(props: { balance: number; limit: number }) {
  const used = () => (props.limit > 0 ? Math.min(100, Math.round((props.balance / props.limit) * 100)) : props.balance > 0 ? 100 : 0);
  const left = () => Math.max(0, props.limit - props.balance);
  return (
    <div>
      <div data-slot="limit-head" class="flex items-center justify-between gap-2" style={{ 'font-size': '13px' }}>
        <span class="text-muted-foreground">
          Лимит {formatUZS(props.limit)} · занято {used()}%
        </span>
        <span class={left() > 0 ? 'text-money-in print:text-black' : 'text-money-out print:text-black'} style={{ 'font-weight': 600 }}>
          {left() > 0 ? `можно ещё ${formatUZS(left())}` : 'лимит исчерпан'}
        </span>
      </div>
      <Progress value={used()} class="mt-3" indicatorClass={used() >= 100 ? 'bg-money-out' : used() >= 80 ? 'bg-money-debt' : undefined} />
    </div>
  );
}

/** Как клиент брал и возвращал: факты из журнала долгов */
export function CreditStats(props: { credit: CreditHistory }) {
  const c = () => props.credit;
  return (
    <div class={lineStack}>
      <div {...lineRow()}>
        <span class={lineLabel}>Брал в долг</span>
        <span class={lineValue}>
          {c().debtsCount} раз · {formatUZS(c().totalBorrowed)}
        </span>
      </div>
      <div {...lineRow()}>
        <span class={lineLabel}>Вернул вовремя</span>
        <span class={lineValue}>{c().closedCount === 0 ? '—' : `${c().onTimeCount} из ${c().closedCount} (${Math.round((c().onTimeRate ?? 0) * 100)}%)`}</span>
      </div>
      <div {...lineRow()}>
        <span class={lineLabel}>В среднем возвращает за</span>
        <span class={lineValue}>{c().avgDaysToRepay === null ? '—' : `${c().avgDaysToRepay} дн.`}</span>
      </div>
      <div {...lineRow()}>
        <span class={lineLabel}>Самая долгая просрочка</span>
        <span class={cn(lineValue, c().maxOverdueDays > 0 ? 'text-money-out print:text-black' : '')}>{c().maxOverdueDays > 0 ? `${c().maxOverdueDays} дн.` : 'не было'}</span>
      </div>
      <Show when={c().writtenOffCount > 0}>
        <div {...lineRow()}>
          <span class={lineLabel}>Списанных долгов</span>
          <span class={cn(lineValue, 'text-money-out print:text-black')}>{c().writtenOffCount}</span>
        </div>
      </Show>
      <Show when={c().nextDueDate}>
        <div {...lineRow()}>
          <span class={lineLabel}>Срок возврата</span>
          <span class={cn(lineValue, c().currentOverdueDays > 0 ? 'text-money-out print:text-black' : '')}>{formatDate(c().nextDueDate!)}</span>
        </div>
      </Show>
      <Show when={c().currentOverdueDays > 0}>
        <div {...lineRow()}>
          <span class={lineLabel}>Просрочка сейчас</span>
          <span class={cn(lineValue, 'text-money-out print:text-black')}>{c().currentOverdueDays} дн.</span>
        </div>
      </Show>
    </div>
  );
}

/**
 * Шкала доверия по цветам (как TrustScale у React): все четыре уровня, текущий выделен.
 * Под каждым — что он значит для кассира: сколько можно в долг и кто записывает.
 */
export function TrustScale(props: { status: TrustStatus; limits: { normal: number; reliable: number } | null; personalLimit: number | null }) {
  const what = (t: TrustStatus) =>
    ({
      reliable: `Возвращает вовремя. Лимит ${props.limits ? formatUZS(props.limits.reliable) : 'повышенный'}.`,
      normal: `Обычные условия. Лимит ${props.limits ? formatUZS(props.limits.normal) : 'клуба'}.`,
      watch: 'Были просрочки. Долг записывает только администратор.',
      stop: 'В долг не дают. Исключение — администратор, с причиной.',
    })[t];
  return (
    <div class="flex flex-col gap-1.5">
      <For each={TRUST_ORDER}>
        {(t) => (
          <div class={cn('flex items-start gap-2.5 rounded-md border border-transparent px-2.5 py-2 opacity-70', trustVars[t], t === props.status && 'border-[var(--trust)] bg-[var(--trust-soft)] opacity-100')}>
            <span class="mt-1 size-3 shrink-0 rounded-full bg-[var(--trust)]" aria-hidden="true" />
            <div class="min-w-0">
              <div class={cn('flex flex-wrap items-center gap-2 font-semibold', t === props.status && 'text-[var(--trust)]')}>
                {TRUST_LABELS[t]}
                <Show when={t === props.status}>
                  <span class="rounded-full bg-[var(--trust)] px-1.5 py-px text-[11px] font-bold tracking-[0.04em] text-[#10141b] uppercase">сейчас</span>
                </Show>
              </div>
              <div class="text-[13px] text-muted-foreground">{what(t)}</div>
            </div>
          </div>
        )}
      </For>
      <Show when={props.personalLimit !== null}>
        <Alert variant="info">
          <Icon name="wallet" size={20} />
          <span>У клиента личный лимит {formatUZS(props.personalLimit!)} — он важнее лимита по уровню.</span>
        </Alert>
      </Show>
    </div>
  );
}
