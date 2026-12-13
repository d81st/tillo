/** @jsxImportSource solid-js */
import { createSignal, For, Index, Show, untrack } from 'solid-js';
import { createStore } from 'solid-js/store';
import { cn } from '@/lib/utils';
import { formatUZS } from '../../../shared/format';
import type { Product } from '../../../core/catalog/catalog.types';
import * as barApi from '../../../core/bar/bar.api';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, Field, IconButton, MoneyInput, Segmented, Sheet, SheetActions, fieldMsg, useAction } from '../../../solid/shared/ui';

type Row = { kind: 'one' | 'add'; group: string; name: string; priceDelta: number | null };

/**
 * Варианты и добавки блюда (как DishOptionsEditor у React): «один из группы» (размер, мясо — гость выбирает ровно один)
 * и «добавки» по желанию (сыр, соус). У каждого — прибавка к цене (можно 0). Строки — по месту: поле, в котором
 * печатают, не пересоздаётся.
 */
export default function DishOptionsEditor(props: { product: Product; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const product = untrack(() => props.product);
  const [rows, setRows] = createStore<Row[]>((product.options ?? []).map((o) => ({ kind: o.kind, group: o.group, name: o.name, priceDelta: o.priceDelta })));
  const [error, setError] = createSignal('');
  const groups = () => [...new Set(rows.filter((r) => r.kind === 'one' && r.group.trim()).map((r) => r.group.trim()))];

  async function save() {
    setError('');
    const clean = rows.filter((r) => r.name.trim());
    if (clean.some((r) => r.kind === 'one' && !r.group.trim())) return setError('У варианта «один из» укажите группу — например, «Размер» или «Мясо»');
    const res = await run(
      () => barApi.setProductOptions(product.id, { options: clean.map((r) => ({ kind: r.kind, group: r.group.trim(), name: r.name.trim(), priceDelta: r.priceDelta ?? 0 })) }),
      { success: 'Варианты сохранены', onError: (e) => (setError(e instanceof Error ? e.message : 'Ошибка'), true) },
    );
    if (res) props.onDone();
  }

  return (
    <Sheet title={`Варианты — ${product.name}`} onClose={props.onClose} locked={pending()} wide footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={save} loading={pending()} />}>
      <div class="text-[13px] text-muted-foreground">
        Цена блюда — {formatUZS(props.product.price)}. «Один из группы» гость выбирает обязательно (например, размер), «Добавки» — по желанию.
      </div>
      <Show when={groups().length > 0}>
        <datalist id="dish-groups">
          <For each={groups()}>{(g) => <option value={g} />}</For>
        </datalist>
      </Show>
      <div class="flex flex-col gap-2">
        <Index each={rows}>
          {(r, i) => (
            <div class="flex flex-col gap-2 rounded-md border border-border p-2.5">
              <div class="flex items-center gap-2">
                <div class="min-w-0 flex-1">
                  <Segmented
                    block
                    value={r().kind}
                    onChange={(kind) => setRows(i, 'kind', kind)}
                    options={[
                      { value: 'one', label: 'Один из группы' },
                      { value: 'add', label: 'Добавка' },
                    ]}
                  />
                </div>
                <IconButton icon="trash" label="Убрать вариант" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} />
              </div>
              <div class={cn('grid gap-2', r().kind === 'one' ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]')}>
                <Show when={r().kind === 'one'}>
                  <Input type="text" value={r().group} list="dish-groups" maxLength={40} placeholder="Группа: Размер, Мясо" onInput={(e) => setRows(i, 'group', e.currentTarget.value)} aria-label="Группа" />
                </Show>
                <Input
                  type="text"
                  value={r().name}
                  maxLength={60}
                  placeholder={r().kind === 'one' ? 'Вариант: 0,5 л, Баранина' : 'Добавка: сыр, соус'}
                  onInput={(e) => setRows(i, 'name', e.currentTarget.value)}
                  aria-label="Название"
                />
              </div>
              <Field label="Прибавка к цене" hint="0 — без доплаты">
                <MoneyInput value={r().priceDelta} onChange={(v) => setRows(i, 'priceDelta', v)} />
              </Field>
            </div>
          )}
        </Index>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button tone="secondary" size="sm" icon="plus" onClick={() => setRows(rows.length, { kind: 'one', group: groups()[0] ?? '', name: '', priceDelta: 0 })}>
          Вариант (один из)
        </Button>
        <Button tone="secondary" size="sm" icon="plus" onClick={() => setRows(rows.length, { kind: 'add', group: '', name: '', priceDelta: 0 })}>
          Добавка
        </Button>
      </div>
      <Show when={error()}>
        <div class={fieldMsg}>{error()}</div>
      </Show>
    </Sheet>
  );
}
