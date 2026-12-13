/** @jsxImportSource solid-js */
import { createEffect, createSignal, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatQty, formatUZS, kgText, parseKg } from '../../../shared/format';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, IconButton } from '../../../solid/shared/ui';
import { diffCost, diffText, itemDiff } from '../bar.count';
import type { StockCountItem } from '../bar.types';

export function DiffBadge(props: { it: StockCountItem }) {
  const diff = () => itemDiff(props.it);
  return (
    <Show when={diff() !== null}>
      <Show when={diff() !== 0} fallback={<span class="text-[13px] font-semibold text-money-in">сходится</span>}>
        <span class={cn('text-right text-[13px] font-semibold tabular-nums', diff()! < 0 ? 'text-money-out' : 'text-money-debt')}>
          {diffText(props.it, diff()!)}
          <small class="block font-normal text-muted-foreground">{formatUZS(Math.abs(diffCost(props.it, diff()!)))}</small>
        </span>
      </Show>
    </Show>
  );
}

/**
 * Строка пересчёта (как CountRow.tsx): сколько в системе и поле «насчитали». Сохраняется по Enter или при уходе с поля.
 * Товар на вес вводят в килограммах («1,25»), хранится в граммах. Насчитанное на другом телефоне приходит в строку
 * само — но не в поле, в котором сейчас печатают.
 */
export default function CountRow(props: {
  it: StockCountItem;
  editable: boolean;
  /** Найден сканером — поставить курсор в поле */
  focus?: boolean;
  onSave: (qty: number | null) => Promise<void>;
}) {
  let input: HTMLInputElement | undefined;
  const it = () => props.it;
  const show = (q: number | null) => (q === null ? '' : it().byWeight ? kgText(q) : String(q));
  const [value, setValue] = createSignal(show(it().countedQty));
  const [saving, setSaving] = createSignal(false);
  // Пришло новое «насчитали» (своё сохранение или другой телефон) — в поле, если в нём сейчас не печатают
  createEffect(on(() => it().countedQty, (q) => document.activeElement !== input && setValue(show(q)), { defer: true }));
  createEffect(() => props.focus && queueMicrotask(() => input?.focus()));

  const parsed = (): number | null | 'bad' => {
    const t = value().trim();
    if (!t) return null;
    if (it().byWeight) return parseKg(t) ?? 'bad';
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 ? n : 'bad';
  };
  const commit = async (next?: number | null) => {
    const q = next !== undefined ? next : parsed();
    if (q === 'bad' || q === it().countedQty) {
      if (q === 'bad' || value() !== show(it().countedQty)) setValue(show(it().countedQty));
      return;
    }
    setSaving(true);
    try {
      await props.onSave(q);
    } finally {
      setSaving(false);
      if (document.activeElement !== input) setValue(show(it().countedQty));
    }
  };

  return (
    <div class={cn('flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2.5 last:border-b-0', it().countedQty !== null && 'bg-[var(--accent-soft)]/40')}>
      <div class="min-w-0 flex-1 basis-[180px]">
        <div class="truncate font-semibold">{it().name}</div>
        <div class="text-[12.5px] text-muted-foreground">
          {it().category || 'Без категории'} ·{' '}
          {it().delta !== null && it().expectedQty !== null
            ? `было ${formatQty(it().expectedQty!, it(), { unit: true })} → стало ${formatQty(it().countedQty ?? it().expectedQty!, it(), { unit: true })}`
            : !props.editable && it().countedQty === null
              ? 'не считали'
              : `в системе ${formatQty(it().systemQty, it(), { unit: true })}`}
          {it().countedBy ? ` · считал ${it().countedBy}` : ''}
        </div>
      </div>
      <div class="flex items-center gap-2">
        <Show when={props.editable} fallback={<span class="w-24 text-right tabular-nums">{it().countedQty === null ? '—' : formatQty(it().countedQty!, it(), { unit: true })}</span>}>
          <Input
            ref={input}
            type="text"
            inputmode={it().byWeight ? 'decimal' : 'numeric'}
            class="w-24 text-right tabular-nums"
            placeholder={it().byWeight ? 'кг' : 'шт'}
            aria-label={`Насчитали «${it().name}»${it().byWeight ? ', кг' : ''}`}
            value={value()}
            disabled={saving()}
            onInput={(e) => {
              const v = e.currentTarget.value.replace(it().byWeight ? /[^\d.,]/g : /\D/g, '');
              if (e.currentTarget.value !== v) e.currentTarget.value = v;
              setValue(v);
            }}
            onBlur={() => void commit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <Show
            when={it().countedQty === null}
            fallback={<IconButton icon="close" label={`Снять отметку «${it().name}»`} disabled={saving()} onClick={() => void commit(null)} />}
          >
            <Button tone="secondary" size="sm" disabled={saving()} onClick={() => void commit(it().systemQty < 0 ? 0 : it().systemQty)} aria-label={`«${it().name}»: столько же, сколько в системе`}>
              = как в системе
            </Button>
          </Show>
        </Show>
        <span class="w-[92px]">
          <DiffBadge it={it()} />
        </span>
      </div>
    </div>
  );
}
