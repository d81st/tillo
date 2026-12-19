/** @jsxImportSource solid-js */
import { createMemo, For, Index, Show } from 'solid-js';
import { defaultMaterials, type CaseDetails } from '@expertise-valuation';
import { formatUZS } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, MoneyInput } from '../../../solid/shared/ui';
import * as expertiseApi from '../expertise.api';
import { patchAt, removeAt } from './draft.rules';
import { NumField, RowCard } from './fields.solid';
import type { Draft } from './caseDraft';

/** Запчасти (с износом по оценке автомобиля) и материалы (грунтовка, шпатлёвка и т. п.) */
export default function PartsSection(props: { draft: Draft; ro: boolean }) {
  const d = () => props.draft.details();
  const { setD } = props.draft;
  const wear = () => props.draft.totals().valuation.partsWearPct;
  // Названия и цены из прошлых дел: выбрал знакомую запчасть — цена подставляется, если ещё не введена.
  // Справочник грузится по модели (без тем: каждое автосохранение дела иначе перечитывало бы его)
  const model = createMemo(() => props.draft.basics().carModel);
  const sug = createLiveQuery({ source: model, fetch: (m) => expertiseApi.partSuggestions(m), key: 'name' });
  const known = createMemo(() => new Map((sug.data() ?? []).map((x) => [x.name.toLowerCase(), x])));
  const patch = <K extends 'parts' | 'materials'>(key: K, i: number, p: Partial<CaseDetails[K][number]>) => setD(key, patchAt(d()[key] as CaseDetails[K][number][], i, p) as CaseDetails[K]);
  const setName = (i: number, name: string) => {
    const hit = known().get(name.trim().toLowerCase());
    patch('parts', i, hit && d().parts[i].price === 0 ? { name, price: hit.price } : { name });
  };
  const addDefaults = () => {
    const have = new Set(d().materials.map((m) => m.name));
    setD('materials', [...d().materials, ...defaultMaterials().materials.filter((m) => !have.has(m.name)).map((m) => ({ name: m.name, qty: m.qty, unit: m.unit, price: m.price }))]);
  };
  return (
    <div class="flex flex-col gap-4">
      <datalist id="exp-part-names">
        <For each={sug.data() ?? []}>{(x) => <option value={x.name}>{formatUZS(x.price)}</option>}</For>
      </datalist>
      <section class="flex flex-col gap-2">
        <b>Запчасти</b>
        <div class="text-[13px] text-muted-foreground">
          Износ запчастей по оценке: <b class="text-foreground">{wear()}%</b> (не больше 50%, п. 86). К сумме запчастей применяется он.
        </div>
        <Index each={d().parts}>
          {(p, i) => (
            <RowCard label={p().name} disabled={props.ro} onRemove={() => setD('parts', removeAt(d().parts, i))}>
              <div class="col-span-2">
                <Input type="text" value={p().name} maxLength={255} disabled={props.ro} placeholder="Название запчасти" aria-label="Название запчасти" list="exp-part-names" onInput={(e) => setName(i, e.currentTarget.value)} />
              </div>
              <NumField value={p().qty} max={1000} disabled={props.ro} placeholder="Кол-во" label="Количество" onChange={(q) => patch('parts', i, { qty: q ?? 1 })} />
              <MoneyInput value={p().price} onChange={(x) => patch('parts', i, { price: x ?? 0 })} disabled={props.ro} />
              <div class="col-span-2 text-right text-[13px] text-muted-foreground">
                Сумма <b class="text-foreground tabular-nums">{formatUZS(p().qty * p().price)}</b>
              </div>
            </RowCard>
          )}
        </Index>
        <Show when={!props.ro}>
          <Button tone="ghost" size="sm" icon="plus" class="self-start" onClick={() => setD('parts', [...d().parts, { name: '', qty: 1, price: 0 }])}>
            Запчасть
          </Button>
        </Show>
      </section>

      <section class="flex flex-col gap-2 border-t border-border pt-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <b>Материалы</b>
          <Show when={!props.ro}>
            <Button size="sm" onClick={addDefaults}>
              Стандартные материалы
            </Button>
          </Show>
        </div>
        <Index each={d().materials}>
          {(m, i) => (
            <RowCard label={m().name} disabled={props.ro} onRemove={() => setD('materials', removeAt(d().materials, i))}>
              <div class="col-span-2">
                <Input type="text" value={m().name} maxLength={255} disabled={props.ro} placeholder="Название материала" aria-label="Название материала" onInput={(e) => patch('materials', i, { name: e.currentTarget.value })} />
              </div>
              <NumField value={m().qty} decimal max={1_000_000} disabled={props.ro} placeholder="Кол-во" label="Количество" onChange={(q) => patch('materials', i, { qty: q ?? 1 })} />
              <Input type="text" value={m().unit} maxLength={20} disabled={props.ro} placeholder="Ед. (кг, л, шт.)" aria-label="Единица" onInput={(e) => patch('materials', i, { unit: e.currentTarget.value })} />
              <MoneyInput value={m().price} onChange={(x) => patch('materials', i, { price: x ?? 0 })} disabled={props.ro} />
              <div class="flex min-h-11 items-center justify-end text-[13px] text-muted-foreground">
                Сумма&nbsp;<b class="text-foreground tabular-nums">{formatUZS(Math.round(m().qty * m().price))}</b>
              </div>
            </RowCard>
          )}
        </Index>
        <Show when={!props.ro}>
          <Button tone="ghost" size="sm" icon="plus" class="self-start" onClick={() => setD('materials', [...d().materials, { name: '', qty: 1, unit: '', price: 0 }])}>
            Материал
          </Button>
        </Show>
      </section>
    </div>
  );
}
