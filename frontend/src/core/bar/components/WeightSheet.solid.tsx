/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS, kgText, lineAmount, parseKg } from '../../../shared/format';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Field, Sheet, SheetActions } from '../../../solid/shared/ui';
import type { Product } from '../../catalog/catalog.types';

const QUICK = [100, 250, 500, 750, 1000, 2000];

/**
 * Товар на вес (как WeightSheet.tsx): кассир вводит вес в килограммах («0,45») или жмёт быструю кнопку — сумма
 * считается сразу. Остаток «в наличии» — живой: товар — из хранилища страницы, продали на другой кассе — видно сразу.
 */
export default function WeightSheet(props: {
  product: Pick<Product, 'name' | 'price' | 'trackStock' | 'stockQty'>;
  /** Уже в корзине, граммы */
  current: number;
  onClose: () => void;
  onDone: (grams: number) => void;
}) {
  const [text, setText] = createSignal(props.current ? kgText(props.current) : '');
  const grams = () => parseKg(text());
  const left = () => (props.product.trackStock ? props.product.stockQty : null);
  const tooMuch = () => grams() !== null && left() !== null && grams()! > left()!;
  const error = () =>
    text() && grams() === null ? 'Введите вес числом, например 0,45' : tooMuch() ? `В наличии только ${kgText(left()!)} кг` : grams() !== null && grams()! > 100_000 ? 'Не больше 100 кг за раз' : undefined;
  const ok = () => grams() !== null && grams()! > 0 && !error();
  const submit = () => ok() && props.onDone(grams()!);

  return (
    <Sheet
      title={props.product.name}
      onClose={props.onClose}
      footer={<SheetActions onCancel={props.onClose} primaryText={ok() ? `В корзину · ${formatUZS(lineAmount(props.product.price, grams()!, true))}` : 'В корзину'} onPrimary={submit} disabled={!ok()} />}
    >
      <div class="flex flex-col gap-3">
        <div class="flex items-baseline justify-between text-[14px] text-muted-foreground">
          <span>{formatUZS(props.product.price)} за кг</span>
          <Show when={left() !== null}>
            <span>в наличии {kgText(left()!)} кг</span>
          </Show>
        </div>
        <Field label="Вес, кг" error={error()}>
          <Input
            ref={(el) => queueMicrotask(() => el.focus())}
            inputmode="decimal"
            placeholder="0,000"
            value={text()}
            class="h-14 text-center font-mono text-[28px] font-bold tabular-nums"
            onInput={(e) => {
              const v = e.currentTarget.value.replace(/[^\d.,]/g, '');
              if (e.currentTarget.value !== v) e.currentTarget.value = v;
              setText(v);
            }}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </Field>
        <div class="grid grid-cols-3 gap-1.5">
          <For each={QUICK}>
            {(g) => (
              <button
                type="button"
                onClick={() => setText(kgText(g))}
                class={cn('min-h-11 rounded-md border border-border bg-surface-2 text-[14px] font-semibold tabular-nums', grams() === g && 'border-primary bg-[var(--accent-soft)] text-primary')}
              >
                {g < 1000 ? `${g} г` : `${g / 1000} кг`}
              </button>
            )}
          </For>
        </div>
        <Show when={ok()}>
          <div class="flex items-baseline justify-between rounded-md bg-surface-2 px-3 py-2.5">
            <span class="text-muted-foreground">
              {kgText(grams()!)} кг × {formatUZS(props.product.price)}
            </span>
            <b class="font-mono text-[20px] tabular-nums">{formatUZS(lineAmount(props.product.price, grams()!, true))}</b>
          </div>
        </Show>
      </div>
    </Sheet>
  );
}
