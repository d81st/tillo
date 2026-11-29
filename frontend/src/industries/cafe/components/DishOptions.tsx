import { useState } from 'react';
import { formatUZS } from '../../../shared/format';
import { Button, Field, IconButton, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, fieldMsg, useAction } from '../../../shared/ui';
import type { Product, ProductOption } from '../../../core/catalog';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { barApi } from '../../../core/bar';

type Row = { kind: 'one' | 'add'; group: string; name: string; priceDelta: number | null };

const sign = (n: number) => (n > 0 ? `+${formatUZS(n)}` : n < 0 ? `−${formatUZS(-n)}` : '');

/**
 * Варианты и добавки блюда: «один из группы» (размер, мясо — гость выбирает ровно один)
 * и «добавки» по желанию (сыр, соус). У каждого — прибавка к цене (можно 0).
 */
export function DishOptionsEditor({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [rows, setRows] = useState<Row[]>(
    (product.options ?? []).map((o) => ({ kind: o.kind, group: o.group, name: o.name, priceDelta: o.priceDelta })),
  );
  const [error, setError] = useState('');
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const groups = [...new Set(rows.filter((r) => r.kind === 'one' && r.group.trim()).map((r) => r.group.trim()))];

  async function save() {
    setError('');
    const clean = rows.filter((r) => r.name.trim());
    if (clean.some((r) => r.kind === 'one' && !r.group.trim())) return setError('У варианта «один из» укажите группу — например, «Размер» или «Мясо»');
    const res = await run(
      () =>
        barApi.setProductOptions(product.id, { options: clean.map((r) => ({ kind: r.kind, group: r.group.trim(), name: r.name.trim(), priceDelta: r.priceDelta ?? 0 })) }),
      { success: 'Варианты сохранены', onError: (e) => (setError(e instanceof Error ? e.message : 'Ошибка'), true) },
    );
    if (res) onDone();
  }

  return (
    <Sheet title={`Варианты — ${product.name}`} onClose={onClose} locked={pending} wide footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} />}>
      <div className="text-[13px] text-muted-foreground">
        Цена блюда — {formatUZS(product.price)}. «Один из группы» гость выбирает обязательно (например, размер), «Добавки» — по желанию.
      </div>
      {groups.length > 0 && <datalist id="dish-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>}
      <div className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-md border border-border p-2.5">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Segmented
                  block
                  value={r.kind}
                  onChange={(kind) => set(i, { kind })}
                  options={[
                    { value: 'one', label: 'Один из группы' },
                    { value: 'add', label: 'Добавка' },
                  ]}
                />
              </div>
              <IconButton icon="trash" label="Убрать вариант" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} />
            </div>
            <div className={cn('grid gap-2', r.kind === 'one' ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]')}>
              {r.kind === 'one' && (
                <Input type="text" value={r.group} list="dish-groups" maxLength={40} placeholder="Группа: Размер, Мясо" onChange={(e) => set(i, { group: e.target.value })} aria-label="Группа" />
              )}
              <Input type="text" value={r.name} maxLength={60} placeholder={r.kind === 'one' ? 'Вариант: 0,5 л, Баранина' : 'Добавка: сыр, соус'} onChange={(e) => set(i, { name: e.target.value })} aria-label="Название" />
            </div>
            <Field label="Прибавка к цене" hint="0 — без доплаты">
              <MoneyInput value={r.priceDelta} onChange={(v) => set(i, { priceDelta: v })} />
            </Field>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary" size="sm" icon="plus" onClick={() => setRows((r) => [...r, { kind: 'one', group: groups[0] ?? '', name: '', priceDelta: 0 }])}>
          Вариант (один из)
        </Button>
        <Button tone="secondary" size="sm" icon="plus" onClick={() => setRows((r) => [...r, { kind: 'add', group: '', name: '', priceDelta: 0 }])}>
          Добавка
        </Button>
      </div>
      {error && <div className={fieldMsg}>{error}</div>}
    </Sheet>
  );
}

/** Выбор вариантов при заказе: группы «один из» — обязательно, добавки — по желанию; количество и комментарий */
export function DishOptionsPicker({
  product,
  onClose,
  onAdd,
}: {
  product: Product;
  onClose: () => void;
  onAdd: (v: { options: number[]; qty: number; note: string }) => Promise<boolean>;
}) {
  const opts: ProductOption[] = product.options ?? [];
  const groups = [...new Set(opts.filter((o) => o.kind === 'one').map((o) => o.group))];
  const adds = opts.filter((o) => o.kind === 'add');
  const [one, setOne] = useState<Record<string, number>>(() => Object.fromEntries(groups.map((g) => [g, opts.find((o) => o.kind === 'one' && o.group === g)!.id])));
  const [picked, setPicked] = useState<number[]>([]);
  const [qty, setQty] = useState('1');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = [...Object.values(one), ...picked];
  const price = Math.max(0, product.price + opts.filter((o) => chosen.includes(o.id)).reduce((s, o) => s + o.priceDelta, 0));
  const n = Math.max(1, Math.min(99, Number(qty) || 1));

  return (
    <Sheet
      title={product.name}
      onClose={onClose}
      locked={busy}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={`Добавить · ${formatUZS(price * n)}`}
          loading={busy}
          onPrimary={async () => {
            setBusy(true);
            const ok = await onAdd({ options: chosen, qty: n, note: note.trim() });
            setBusy(false);
            if (ok) onClose();
          }}
        />
      }
    >
      {groups.map((g) => (
        <Field key={g} label={g}>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={g}>
            {opts.filter((o) => o.kind === 'one' && o.group === g).map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={one[g] === o.id}
                onClick={() => setOne((x) => ({ ...x, [g]: o.id }))}
                className={cn('min-h-[44px] rounded-md border px-3 text-left', one[g] === o.id ? 'border-primary bg-[var(--accent-soft)] font-semibold' : 'border-border bg-surface-2')}
              >
                {o.name} {o.priceDelta ? <span className="text-[12.5px] text-muted-foreground">{sign(o.priceDelta)}</span> : null}
              </button>
            ))}
          </div>
        </Field>
      ))}
      {adds.length > 0 && (
        <Field label="Добавки">
          <div className="flex flex-wrap gap-1.5">
            {adds.map((o) => {
              const on = picked.includes(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPicked((x) => (on ? x.filter((y) => y !== o.id) : [...x, o.id]))}
                  className={cn('min-h-[44px] rounded-md border px-3 text-left', on ? 'border-primary bg-[var(--accent-soft)] font-semibold' : 'border-border bg-surface-2')}
                >
                  {on ? '✓ ' : '+ '}
                  {o.name} {o.priceDelta ? <span className="text-[12.5px] text-muted-foreground">{sign(o.priceDelta)}</span> : null}
                </button>
              );
            })}
          </div>
        </Field>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-2">
        <Field label="Количество">
          <NumberStepper value={qty} onChange={setQty} min={1} max={99} label="Количество" />
        </Field>
        <Field label="Комментарий">
          <Input type="text" value={note} maxLength={120} placeholder="без лука, острое…" onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

/** Для меню товара в «Баре»: грузится, только когда открыли */
export default DishOptionsEditor;
