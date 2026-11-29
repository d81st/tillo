import { useEffect, useState } from 'react';
import { formatQty, formatUZS, kgText, parseKg } from '../../../shared/format';
import { Button, IconButton } from '../../../shared/ui';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import type { StockCountItem } from '../bar.types';

/** Деньги расхождения: штуки × цена закупки или граммы × цена за кг / 1000 */
export function diffCost(it: Pick<StockCountItem, 'byWeight' | 'costPrice'>, diff: number): number {
  return it.byWeight ? Math.round((it.costPrice * diff) / 1000) : it.costPrice * diff;
}

/** Расхождение товара: после проведения — записанное, до — «насчитали − ожидалось в момент подсчёта» */
export function itemDiff(it: StockCountItem): number | null {
  if (it.delta !== null) return it.delta;
  if (it.countedQty === null || it.expectedQty === null) return null;
  return it.countedQty - it.expectedQty;
}

function diffText(it: StockCountItem, diff: number): string {
  const sign = diff > 0 ? '+' : '−';
  const abs = Math.abs(diff);
  return `${sign}${it.byWeight ? `${kgText(abs)} кг` : abs}`;
}

export function DiffBadge({ it }: { it: StockCountItem }) {
  const diff = itemDiff(it);
  if (diff === null) return null;
  if (diff === 0) return <span className="text-[13px] font-semibold text-money-in">сходится</span>;
  return (
    <span className={cn('text-right text-[13px] font-semibold tabular-nums', diff < 0 ? 'text-money-out' : 'text-money-debt')}>
      {diffText(it, diff)}
      <small className="block font-normal text-muted-foreground">{formatUZS(Math.abs(diffCost(it, diff)))}</small>
    </span>
  );
}

/**
 * Строка пересчёта: сколько в системе и поле «насчитали». Сохраняется по Enter или при уходе с поля.
 * Товар на вес вводят в килограммах («1,25»), хранится в граммах.
 */
export default function CountRow({
  it,
  editable,
  focus,
  onSave,
}: {
  it: StockCountItem;
  editable: boolean;
  /** Найден сканером — поставить курсор в поле */
  focus?: boolean;
  onSave: (qty: number | null) => Promise<void>;
}) {
  const show = (q: number | null) => (q === null ? '' : it.byWeight ? kgText(q) : String(q));
  const [value, setValue] = useState(show(it.countedQty));
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(show(it.countedQty)), [it.countedQty]); // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = (): number | null | 'bad' => {
    const t = value.trim();
    if (!t) return null;
    if (it.byWeight) return parseKg(t) ?? 'bad';
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 ? n : 'bad';
  };
  const commit = async (next?: number | null) => {
    const q = next !== undefined ? next : parsed();
    if (q === 'bad' || q === it.countedQty) {
      if (q === 'bad') setValue(show(it.countedQty));
      return;
    }
    setSaving(true);
    try {
      await onSave(q);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2.5 last:border-b-0', it.countedQty !== null && 'bg-[var(--accent-soft)]/40')}>
      <div className="min-w-0 flex-1 basis-[180px]">
        <div className="truncate font-semibold">{it.name}</div>
        <div className="text-[12.5px] text-muted-foreground">
          {it.category || 'Без категории'} ·{' '}
          {it.delta !== null && it.expectedQty !== null
            ? `было ${formatQty(it.expectedQty, it, { unit: true })} → стало ${formatQty(it.countedQty ?? it.expectedQty, it, { unit: true })}`
            : !editable && it.countedQty === null
              ? 'не считали'
              : `в системе ${formatQty(it.systemQty, it, { unit: true })}`}
          {it.countedBy ? ` · считал ${it.countedBy}` : ''}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {editable ? (
          <>
            <Input
              type="text"
              inputMode={it.byWeight ? 'decimal' : 'numeric'}
              autoFocus={focus}
              className="w-24 text-right tabular-nums"
              placeholder={it.byWeight ? 'кг' : 'шт'}
              aria-label={`Насчитали «${it.name}»${it.byWeight ? ', кг' : ''}`}
              value={value}
              disabled={saving}
              onChange={(e) => setValue(e.target.value.replace(it.byWeight ? /[^\d.,]/g : /\D/g, ''))}
              onBlur={() => commit()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
            {it.countedQty === null ? (
              <Button tone="secondary" size="sm" disabled={saving} onClick={() => commit(it.systemQty < 0 ? 0 : it.systemQty)} aria-label={`«${it.name}»: столько же, сколько в системе`}>
                = как в системе
              </Button>
            ) : (
              <IconButton icon="close" label={`Снять отметку «${it.name}»`} disabled={saving} onClick={() => commit(null)} />
            )}
          </>
        ) : (
          <span className="w-24 text-right tabular-nums">{it.countedQty === null ? '—' : formatQty(it.countedQty, it, { unit: true })}</span>
        )}
        <span className="w-[92px]">
          <DiffBadge it={it} />
        </span>
      </div>
    </div>
  );
}
