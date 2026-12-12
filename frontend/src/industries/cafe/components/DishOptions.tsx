import { useState } from 'react';
import { formatUZS } from '../../../shared/format';
import { Button, Field, IconButton, MoneyInput, Segmented, Sheet, SheetActions, fieldMsg, useAction } from '../../../shared/ui';
import type { Product } from '../../../core/catalog';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { barApi } from '../../../core/bar';

type Row = { kind: 'one' | 'add'; group: string; name: string; priceDelta: number | null };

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

/** Для меню товара в «Баре»: грузится, только когда открыли */
export default DishOptionsEditor;
