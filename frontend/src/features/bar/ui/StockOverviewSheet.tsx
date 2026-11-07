import { useState } from 'react';
import { kgText, UNIT_LABELS } from '../../../shared/format';
import { SearchBox, Sheet, itemSub, itemTitle, lineStack } from '../../../shared/ui/index';
import type { Product } from '../../../shared/types';
import { cn } from '@/lib/utils';

/**
 * Все остатки одним списком: сколько на баре и (если склад отдельно) на складе.
 * Нажатие на строку — движение товара (приход, выдача в бар, списание) и его история.
 */
export default function StockOverviewSheet({ products, separate, onPick, onClose }: { products: Product[]; separate: boolean; onPick: (p: Product) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const shown = products.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  // Итоги — в штуках; товар на вес (граммы) в сумму штук не входит
  const pieces = products.filter((p) => !p.byWeight);
  const barTotal = pieces.reduce((s, p) => s + p.stockQty, 0);
  const whTotal = pieces.reduce((s, p) => s + p.warehouseQty, 0);
  return (
    <Sheet title={separate ? 'Склад и бар' : 'Остатки'} onClose={onClose} wide>
      <div className="text-[14px] text-muted-foreground">
        {separate ? `На баре ${barTotal} · на складе ${whTotal} · всего ${barTotal + whTotal}` : `Всего на баре: ${barTotal}`}. Нажмите на товар, чтобы принять приход
        {separate ? ', выдать в бар' : ''} или списать.
      </div>
      {products.length > 8 && <SearchBox type="search" value={q} placeholder="Поиск товара" onChange={(e) => setQ(e.target.value)} />}
      <div className={lineStack}>
        <div className={cn('grid items-center gap-2 border-b border-border pb-1.5 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase', separate ? 'grid-cols-[minmax(0,1fr)_84px_84px]' : 'grid-cols-[minmax(0,1fr)_84px]')}>
          <span>Товар</span>
          <span className="text-right">Бар</span>
          {separate && <span className="text-right">Склад</span>}
        </div>
        {shown.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onPick(p)}
            className={cn(
              'grid min-h-12 w-full items-center gap-2 border-b border-border py-2 text-left last:border-b-0 hover:bg-surface-2',
              separate ? 'grid-cols-[minmax(0,1fr)_84px_84px]' : 'grid-cols-[minmax(0,1fr)_84px]',
            )}
          >
            <span className="min-w-0">
              <span className={itemTitle}>{p.name}</span>
              {!p.isActive && <span className={itemSub}>скрыт из продажи</span>}
            </span>
            <span className={cn('text-right font-mono tabular-nums', p.stockQty <= 0 ? 'text-money-out' : p.lowStock ? 'text-money-debt' : '')}>
              {p.byWeight ? `${kgText(p.stockQty)} кг` : p.stockQty}
              <small className="text-muted-foreground"> {UNIT_LABELS[p.unit]}</small>
            </span>
            {separate && (
              <span className={cn('text-right font-mono tabular-nums', p.warehouseQty <= 0 && 'text-muted-foreground')}>
                {p.byWeight ? `${kgText(p.warehouseQty)} кг` : p.warehouseQty}
              </span>
            )}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
