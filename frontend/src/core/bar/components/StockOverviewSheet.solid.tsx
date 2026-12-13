/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { kgText, UNIT_LABELS } from '../../../shared/format';
import { SearchBox, Sheet, itemSub, itemTitle, lineStack } from '../../../solid/shared/ui';
import type { Product } from '../../catalog/catalog.types';

/**
 * Все остатки одним списком (как StockOverviewSheet.tsx): сколько на баре и (если склад отдельно) на складе. Список —
 * живой, из хранилища страницы: продажа или приход на другой кассе меняют только цифру в своей строке.
 * Нажатие на строку — движение товара (приход, выдача в бар, списание) и его история.
 */
export default function StockOverviewSheet(props: { products: Product[]; separate: boolean; onPick: (p: Product) => void; onClose: () => void }) {
  const [q, setQ] = createSignal('');
  const shown = () => props.products.filter((p) => !q().trim() || p.name.toLowerCase().includes(q().trim().toLowerCase()));
  // Итоги — в штуках; товар на вес (граммы) в сумму штук не входит
  const pieces = () => props.products.filter((p) => !p.byWeight);
  const barTotal = () => pieces().reduce((s, p) => s + p.stockQty, 0);
  const whTotal = () => pieces().reduce((s, p) => s + p.warehouseQty, 0);
  const cols = () => (props.separate ? 'grid-cols-[minmax(0,1fr)_84px_84px]' : 'grid-cols-[minmax(0,1fr)_84px]');
  return (
    <Sheet title={props.separate ? 'Склад и бар' : 'Остатки'} onClose={props.onClose} wide>
      <div class="text-[14px] text-muted-foreground">
        {props.separate ? `На баре ${barTotal()} · на складе ${whTotal()} · всего ${barTotal() + whTotal()}` : `Всего на баре: ${barTotal()}`}. Нажмите на товар, чтобы принять приход
        {props.separate ? ', выдать в бар' : ''} или списать.
      </div>
      <Show when={props.products.length > 8}>
        <SearchBox type="search" value={q()} placeholder="Поиск товара" onInput={(e) => setQ(e.currentTarget.value)} />
      </Show>
      <div class={lineStack}>
        <div class={cn('grid items-center gap-2 border-b border-border pb-1.5 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase', cols())}>
          <span>Товар</span>
          <span class="text-right">Бар</span>
          <Show when={props.separate}>
            <span class="text-right">Склад</span>
          </Show>
        </div>
        <For each={shown()}>
          {(p) => (
            <button
              type="button"
              onClick={() => props.onPick(p)}
              class={cn('grid min-h-12 w-full items-center gap-2 border-b border-border py-2 text-left last:border-b-0 hover:bg-surface-2', cols())}
            >
              <span class="min-w-0">
                <span class={itemTitle}>{p.name}</span>
                <Show when={!p.isActive}>
                  <span class={itemSub}>скрыт из продажи</span>
                </Show>
              </span>
              <span class={cn('text-right font-mono tabular-nums', p.stockQty <= 0 ? 'text-money-out' : p.lowStock ? 'text-money-debt' : '')}>
                {p.byWeight ? `${kgText(p.stockQty)} кг` : p.stockQty}
                <small class="text-muted-foreground"> {UNIT_LABELS[p.unit]}</small>
              </span>
              <Show when={props.separate}>
                <span class={cn('text-right font-mono tabular-nums', p.warehouseQty <= 0 && 'text-muted-foreground')}>{p.byWeight ? `${kgText(p.warehouseQty)} кг` : p.warehouseQty}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
    </Sheet>
  );
}
