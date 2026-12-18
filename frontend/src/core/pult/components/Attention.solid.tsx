/** @jsxImportSource solid-js */
import { createMemo, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS, plural } from '../../../shared/format';
import type { AlertItem } from '../../../shared/screens';
import type { Summary } from '../../../shared/types';
import { buttonVariants } from '../../../solid/components/ui/button.solid';
import { calm } from './parts.solid';

interface Ctx {
  summary: Summary | null;
  /** Пункты модулей (время вышло, брони) — встают по срочности среди пунктов ядра */
  extra: AlertItem[];
  can: (p: string) => boolean;
  hasModule: (m: string) => boolean;
  go: (to: string) => void;
  openShift: () => void;
}

/** Что требует внимания прямо сейчас — от срочного к спокойному (без фреймворка, как buildAlerts у React) */
const TONE: Record<AlertItem['tone'], string> = { danger: 'before:bg-money-out', warning: 'before:bg-money-debt', info: 'before:bg-primary' };

export function buildAlerts({ summary: sm, extra, can, hasModule, go, openShift }: Ctx): AlertItem[] {
  const out: AlertItem[] = [];
  if (!sm) return out;
  if (hasModule('shifts') && !sm.shift && can('shift.open')) {
    out.push({ id: 'shift', tone: 'info', title: 'Смена не открыта', sub: 'Старт сессий и продажи недоступны', action: 'Открыть', run: openShift });
  }
  out.push(...extra);
  if (hasModule('debts')) {
    if (sm.debts.unapprovedCount > 0 && can('debts.approve')) {
      out.push({
        id: 'approve',
        tone: 'info',
        title: `${sm.debts.unapprovedCount} ${plural(sm.debts.unapprovedCount, 'погашение ждёт', 'погашения ждут', 'погашений ждут')} утверждения`,
        sub: `на ${formatUZS(sm.debts.unapprovedTotal)}`,
        action: 'Проверить',
        run: () => go('/debtors?tab=approve'),
      });
    }
    if (sm.debts.dueCount > 0 && (can('debts.manage') || can('reports.view'))) {
      out.push({
        id: 'calls',
        tone: 'warning',
        title: `Пора напомнить о долге: ${sm.debts.dueCount} ${plural(sm.debts.dueCount, 'клиент', 'клиента', 'клиентов')}`,
        sub: 'срок возврата наступил',
        action: 'Список',
        run: () => go('/debtors'),
      });
    }
  }
  if (hasModule('bar') && sm.lowStock > 0) {
    out.push({ id: 'stock', tone: 'warning', title: `${sm.lowStock} ${plural(sm.lowStock, 'товар', 'товара', 'товаров')} на исходе`, sub: 'проверьте склад', action: 'Склад', run: () => go('/bar') });
  }
  const rank = { danger: 0, warning: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

/**
 * Лента «Требует внимания» (как AttentionList): новые пункты въезжают, у каждого — одна кнопка. Строки — по номеру
 * пункта: список пересобирается каждые 5 секунд, а строка и кнопка с фокусом остаются теми же, меняется только текст.
 */
export function AttentionList(props: { items: AlertItem[] }) {
  let seen: Set<string> | null = null;
  const byId = createMemo(() => new Map(props.items.map((a) => [a.id, a])));
  const ids = createMemo(() => props.items.map((a) => a.id), undefined, { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
  // Въезжают только пункты, появившиеся после первого показа
  const fresh = createMemo(() => {
    const first = seen === null;
    if (first) seen = new Set();
    const f = new Set(ids().filter((id) => !first && !seen!.has(id)));
    ids().forEach((id) => seen!.add(id));
    return f;
  });
  return (
    <Show when={ids().length > 0} fallback={<div class={calm}>Всё спокойно — ничего не горит.</div>}>
      <ul class="flex list-none flex-col gap-2">
        <For each={ids()}>
          {(id) => {
            const a = () => byId().get(id)!;
            const isFresh = fresh().has(id);
            return (
              <li
                class={cn(
                  "grid grid-cols-[4px_minmax(0,1fr)_auto] items-center gap-2.5 overflow-hidden rounded-md bg-surface-2 py-2.5 pr-2.5 before:self-stretch before:rounded-r-[4px] before:content-['']",
                  TONE[a().tone],
                  isFresh && 'animate-slide-in motion-reduce:animate-none',
                )}
              >
                <div class="flex min-w-0 flex-col">
                  <b class="text-[14px] leading-[1.25]">{a().title}</b>
                  <Show when={a().sub}>
                    <span class="text-[12.5px] text-muted-foreground">{a().sub}</span>
                  </Show>
                </div>
                <button type="button" data-slot="button" class={buttonVariants({ variant: 'secondary', size: 'sm' })} onClick={() => a().run()}>
                  {a().action}
                </button>
              </li>
            );
          }}
        </For>
      </ul>
    </Show>
  );
}
