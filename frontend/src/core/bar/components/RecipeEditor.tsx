import { formatUZS, UNIT_LABELS } from '../../../shared/format';
import { lineCost, recipeTotal, type RecipeLine } from '../recipe';
import { IconButton } from '../../../shared/ui';
import type { Product } from '../../catalog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';

export { lineCost, recipeError, recipeTotal, type RecipeLine } from '../recipe';

/**
 * Состав блюда: из каких продуктов склада оно готовится и сколько уходит на порцию.
 * Продажа блюда спишет эти продукты; себестоимость считается из их цен закупки.
 */
export default function RecipeEditor({
  lines,
  onChange,
  products,
  selfId,
  costLabel = 'Себестоимость порции',
  perLabel = 'на порцию',
}: {
  lines: RecipeLine[];
  onChange: (lines: RecipeLine[]) => void;
  products: Product[];
  selfId?: number;
  /** Подпись итога: «Себестоимость порции» у блюда, «Материалы на услугу» у салона */
  costLabel?: string;
  perLabel?: string;
}) {
  const byId = new Map(products.map((p) => [p.id, p]));
  // Продукт — любой видимый товар, кроме самого блюда и других блюд со своей техкартой
  const candidates = products
    .filter((p) => p.isActive && p.id !== selfId && !p.recipe && !lines.some((l) => l.ingredientId === p.id))
    .sort((a, b) => Number(a.forSale !== false) - Number(b.forSale !== false) || a.name.localeCompare(b.name, 'ru'));
  const raw = candidates.filter((p) => p.forSale === false);
  const other = candidates.filter((p) => p.forSale !== false);
  const set = (i: number, qty: string) => onChange(lines.map((l, k) => (k === i ? { ...l, qty: qty.replace(/\D/g, '') } : l)));
  const total = recipeTotal(lines, products);

  return (
    <div className="flex flex-col gap-2">
      {lines.map((l, i) => {
        const p = byId.get(l.ingredientId);
        const unit = p?.byWeight ? 'г' : UNIT_LABELS[p?.unit ?? 'pcs'];
        return (
          <div key={l.ingredientId} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
            <span className="min-w-0 flex-1 basis-40">
              <span className="block truncate font-semibold">{p?.name ?? 'Товар скрыт'}</span>
              <small className="block text-[12px] text-muted-foreground">
                {p ? `${formatUZS(p.costPrice)}${p.byWeight ? '/кг' : ''} · ${perLabel} ${formatUZS(Math.round(lineCost(p, Number(l.qty) || 0)))}` : ''}
              </small>
            </span>
            <span className="flex items-center gap-1.5">
              <Input
                type="text"
                inputMode="numeric"
                className="w-24 text-right tabular-nums"
                value={l.qty}
                aria-label={`Количество «${p?.name ?? ''}», ${unit}`}
                placeholder={p?.byWeight ? '150' : '1'}
                onChange={(e) => set(i, e.target.value)}
              />
              <span className="w-8 text-muted-foreground">{unit}</span>
              <IconButton icon="close" label={`Убрать «${p?.name ?? ''}»`} onClick={() => onChange(lines.filter((_, k) => k !== i))} />
            </span>
          </div>
        );
      })}
      {lines.length < 40 && candidates.length > 0 && (
        <NativeSelect
          value=""
          aria-label="Добавить продукт в состав"
          onChange={(e) => {
            const id = Number(e.target.value);
            if (id) onChange([...lines, { ingredientId: id, qty: '' }]);
          }}
        >
          <option value="">+ Добавить продукт…</option>
          {raw.length > 0 && (
            <optgroup label="Сырьё">
              {raw.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.byWeight ? ' (г)' : ''}
                </option>
              ))}
            </optgroup>
          )}
          {other.length > 0 && (
            <optgroup label="Товары">
              {other.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.byWeight ? ' (г)' : ''}
                </option>
              ))}
            </optgroup>
          )}
        </NativeSelect>
      )}
      {lines.length > 0 && (
        <div className="flex items-baseline justify-between text-[14px]">
          <span className="text-muted-foreground">{costLabel}</span>
          <b className="tabular-nums">{formatUZS(total)}</b>
        </div>
      )}
    </div>
  );
}
