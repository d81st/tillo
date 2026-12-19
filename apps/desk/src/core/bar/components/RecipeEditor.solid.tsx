/** @jsxImportSource solid-js */
import { For, Index, Show } from 'solid-js';
import { formatUZS, UNIT_LABELS } from '../../../shared/format';
import type { Product } from '../../catalog/catalog.types';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { IconButton } from '../../../solid/shared/ui';
import { lineCost, recipeTotal, type RecipeLine } from '../recipe';

/**
 * Состав (как RecipeEditor.tsx): из каких продуктов склада готовится блюдо или сколько материалов уходит на услугу.
 * Продажа спишет эти продукты; себестоимость считается из их цен закупки. Строки — по месту (Index): поле количества,
 * в котором печатают, не пересоздаётся.
 */
export default function RecipeEditor(props: {
  lines: RecipeLine[];
  onChange: (lines: RecipeLine[]) => void;
  products: Product[];
  selfId?: number;
  /** Подпись итога: «Себестоимость порции» у блюда, «Материалы на услугу» у салона */
  costLabel?: string;
  perLabel?: string;
}) {
  const byId = () => new Map(props.products.map((p) => [p.id, p]));
  // Продукт — любой видимый товар, кроме самого блюда и других блюд со своей техкартой
  const candidates = () =>
    props.products
      .filter((p) => p.isActive && p.id !== props.selfId && !p.recipe && !props.lines.some((l) => l.ingredientId === p.id))
      .sort((a, b) => Number(a.forSale !== false) - Number(b.forSale !== false) || a.name.localeCompare(b.name, 'ru'));
  const raw = () => candidates().filter((p) => p.forSale === false);
  const other = () => candidates().filter((p) => p.forSale !== false);
  const set = (i: number, qty: string) => props.onChange(props.lines.map((l, k) => (k === i ? { ...l, qty: qty.replace(/\D/g, '') } : l)));
  const option = (p: Product) => (
    <option value={p.id}>
      {p.name}
      {p.byWeight ? ' (г)' : ''}
    </option>
  );

  return (
    <div class="flex flex-col gap-2">
      <Index each={props.lines}>
        {(l, i) => {
          const p = () => byId().get(l().ingredientId);
          const unit = () => (p()?.byWeight ? 'г' : UNIT_LABELS[p()?.unit ?? 'pcs']);
          return (
            <div class="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
              <span class="min-w-0 flex-1 basis-40">
                <span class="block truncate font-semibold">{p()?.name ?? 'Товар скрыт'}</span>
                <small class="block text-[12px] text-muted-foreground">
                  {p() ? `${formatUZS(p()!.costPrice)}${p()!.byWeight ? '/кг' : ''} · ${props.perLabel ?? 'на порцию'} ${formatUZS(Math.round(lineCost(p(), Number(l().qty) || 0)))}` : ''}
                </small>
              </span>
              <span class="flex items-center gap-1.5">
                <Input
                  type="text"
                  inputMode="numeric"
                  class="w-24 text-right tabular-nums"
                  value={l().qty}
                  aria-label={`Количество «${p()?.name ?? ''}», ${unit()}`}
                  placeholder={p()?.byWeight ? '150' : '1'}
                  onInput={(e) => set(i, e.currentTarget.value)}
                />
                <span class="w-8 text-muted-foreground">{unit()}</span>
                <IconButton icon="close" label={`Убрать «${p()?.name ?? ''}»`} onClick={() => props.onChange(props.lines.filter((_, k) => k !== i))} />
              </span>
            </div>
          );
        }}
      </Index>
      <Show when={props.lines.length < 40 && candidates().length > 0}>
        <NativeSelect
          value=""
          aria-label="Добавить продукт в состав"
          onChange={(e) => {
            const id = Number(e.currentTarget.value);
            e.currentTarget.value = '';
            if (id) props.onChange([...props.lines, { ingredientId: id, qty: '' }]);
          }}
        >
          <option value="">+ Добавить продукт…</option>
          <Show when={raw().length > 0}>
            <optgroup label="Сырьё">
              <For each={raw()}>{option}</For>
            </optgroup>
          </Show>
          <Show when={other().length > 0}>
            <optgroup label="Товары">
              <For each={other()}>{option}</For>
            </optgroup>
          </Show>
        </NativeSelect>
      </Show>
      <Show when={props.lines.length > 0}>
        <div class="flex items-baseline justify-between text-[14px]">
          <span class="text-muted-foreground">{props.costLabel ?? 'Себестоимость порции'}</span>
          <b class="tabular-nums">{formatUZS(recipeTotal(props.lines, props.products))}</b>
        </div>
      </Show>
    </div>
  );
}
