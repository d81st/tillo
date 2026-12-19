/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS } from '../../../shared/format';
import type { Product, ProductOption } from '../../../core/catalog/catalog.types';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Field, NumberStepper, Sheet, SheetActions } from '../../../solid/shared/ui';

const sign = (n: number) => (n > 0 ? `+${formatUZS(n)}` : n < 0 ? `−${formatUZS(-n)}` : '');

/**
 * Выбор вариантов при заказе (как DishOptionsPicker в DishOptions.tsx): группы «один из» — обязательно (размер, мясо),
 * добавки — по желанию; количество и комментарий для кухни.
 */
export default function DishOptionsPicker(props: { product: Product; onClose: () => void; onAdd: (v: { options: number[]; qty: number; note: string }) => Promise<boolean> }) {
  const opts: ProductOption[] = props.product.options ?? [];
  const groups = [...new Set(opts.filter((o) => o.kind === 'one').map((o) => o.group))];
  const adds = opts.filter((o) => o.kind === 'add');
  const [one, setOne] = createSignal<Record<string, number>>(Object.fromEntries(groups.map((g) => [g, opts.find((o) => o.kind === 'one' && o.group === g)!.id])));
  const [picked, setPicked] = createSignal<number[]>([]);
  const [qty, setQty] = createSignal('1');
  const [note, setNote] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const chosen = () => [...Object.values(one()), ...picked()];
  const price = () => Math.max(0, props.product.price + opts.filter((o) => chosen().includes(o.id)).reduce((s, o) => s + o.priceDelta, 0));
  const n = () => Math.max(1, Math.min(99, Number(qty()) || 1));
  const tile = (on: boolean) => cn('min-h-[44px] rounded-md border px-3 text-left', on ? 'border-primary bg-[var(--accent-soft)] font-semibold' : 'border-border bg-surface-2');
  return (
    <Sheet
      title={props.product.name}
      onClose={props.onClose}
      locked={busy()}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText={`Добавить · ${formatUZS(price() * n())}`}
          loading={busy()}
          onPrimary={async () => {
            setBusy(true);
            const ok = await props.onAdd({ options: chosen(), qty: n(), note: note().trim() });
            setBusy(false);
            if (ok) props.onClose();
          }}
        />
      }
    >
      <For each={groups}>
        {(g) => (
          <Field label={g}>
            <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={g}>
              <For each={opts.filter((o) => o.kind === 'one' && o.group === g)}>
                {(o) => (
                  <button type="button" role="radio" aria-checked={one()[g] === o.id} onClick={() => setOne((x) => ({ ...x, [g]: o.id }))} class={tile(one()[g] === o.id)}>
                    {o.name}{' '}
                    <Show when={o.priceDelta}>
                      <span class="text-[12.5px] text-muted-foreground">{sign(o.priceDelta)}</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Field>
        )}
      </For>
      <Show when={adds.length > 0}>
        <Field label="Добавки">
          <div class="flex flex-wrap gap-1.5">
            <For each={adds}>
              {(o) => {
                const on = () => picked().includes(o.id);
                return (
                  <button type="button" aria-pressed={on()} onClick={() => setPicked((x) => (on() ? x.filter((y) => y !== o.id) : [...x, o.id]))} class={tile(on())}>
                    {on() ? '✓ ' : '+ '}
                    {o.name}{' '}
                    <Show when={o.priceDelta}>
                      <span class="text-[12.5px] text-muted-foreground">{sign(o.priceDelta)}</span>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        </Field>
      </Show>
      <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-2">
        <Field label="Количество">
          <NumberStepper value={qty()} onChange={setQty} min={1} max={99} label="Количество" />
        </Field>
        <Field label="Комментарий">
          <Input type="text" value={note()} maxLength={120} placeholder="без лука, острое…" onInput={(e) => setNote(e.currentTarget.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
