import { defaultMaterials } from '@expertise-valuation';
import { formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import * as expertiseApi from '../expertise.api';
import { Button, MoneyInput } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NumField } from './fields';
import { RowCard, patchAt, removeAt } from './rows';
import type { Draft } from './useCaseDraft';

/** Запчасти (с износом по оценке автомобиля) и материалы (грунтовка, шпатлёвка и т. п.) */
export default function PartsSection({ draft, ro }: { draft: Draft; ro: boolean }) {
  const { details: d, totals, setD } = draft;
  const wear = totals.valuation.partsWearPct;
  // Названия и цены из прошлых дел: выбрал знакомую запчасть — цена подставляется, если ещё не введена
  const model = draft.basics.carModel;
  const sug = usePolling(() => expertiseApi.partSuggestions(model), 0, [model]);
  const known = new Map((sug.data ?? []).map((x) => [x.name.toLowerCase(), x]));
  const setName = (i: number, name: string) => {
    const hit = known.get(name.trim().toLowerCase());
    setD('parts', patchAt(d.parts, i, hit && d.parts[i].price === 0 ? { name, price: hit.price } : { name }));
  };
  const addDefaults = () => {
    const have = new Set(d.materials.map((m) => m.name));
    setD('materials', [...d.materials, ...defaultMaterials().materials.filter((m) => !have.has(m.name)).map((m) => ({ name: m.name, qty: m.qty, unit: m.unit, price: m.price }))]);
  };
  return (
    <div className="flex flex-col gap-4">
      <datalist id="exp-part-names">
        {(sug.data ?? []).map((x) => (
          <option key={x.name} value={x.name}>
            {formatUZS(x.price)}
          </option>
        ))}
      </datalist>
      <section className="flex flex-col gap-2">
        <b>Запчасти</b>
        <div className="text-[13px] text-muted-foreground">
          Износ запчастей по оценке: <b className="text-foreground">{wear}%</b> (не больше 50%, п. 86). К сумме запчастей применяется он.
        </div>
        {d.parts.map((p, i) => (
          <RowCard key={i} label={p.name} disabled={ro} onRemove={() => setD('parts', removeAt(d.parts, i))}>
            <div className="col-span-2">
              <Input type="text" value={p.name} maxLength={255} disabled={ro} placeholder="Название запчасти" aria-label="Название запчасти" list="exp-part-names" onChange={(e) => setName(i, e.target.value)} />
            </div>
            <NumField value={p.qty} max={1000} disabled={ro} placeholder="Кол-во" label="Количество" onChange={(q) => setD('parts', patchAt(d.parts, i, { qty: q ?? 1 }))} />
            <MoneyInput value={p.price} onChange={(x) => setD('parts', patchAt(d.parts, i, { price: x ?? 0 }))} disabled={ro} />
            <div className="col-span-2 text-right text-[13px] text-muted-foreground">
              Сумма <b className="text-foreground tabular-nums">{formatUZS(p.qty * p.price)}</b>
            </div>
          </RowCard>
        ))}
        {!ro && (
          <Button tone="ghost" size="sm" icon="plus" className="self-start" onClick={() => setD('parts', [...d.parts, { name: '', qty: 1, price: 0 }])}>
            Запчасть
          </Button>
        )}
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b>Материалы</b>
          {!ro && (
            <Button size="sm" onClick={addDefaults}>
              Стандартные материалы
            </Button>
          )}
        </div>
        {d.materials.map((m, i) => (
          <RowCard key={i} label={m.name} disabled={ro} onRemove={() => setD('materials', removeAt(d.materials, i))}>
            <div className="col-span-2">
              <Input type="text" value={m.name} maxLength={255} disabled={ro} placeholder="Название материала" aria-label="Название материала" onChange={(e) => setD('materials', patchAt(d.materials, i, { name: e.target.value }))} />
            </div>
            <NumField value={m.qty} decimal max={1_000_000} disabled={ro} placeholder="Кол-во" label="Количество" onChange={(q) => setD('materials', patchAt(d.materials, i, { qty: q ?? 1 }))} />
            <Input type="text" value={m.unit} maxLength={20} disabled={ro} placeholder="Ед. (кг, л, шт.)" aria-label="Единица" onChange={(e) => setD('materials', patchAt(d.materials, i, { unit: e.target.value }))} />
            <MoneyInput value={m.price} onChange={(x) => setD('materials', patchAt(d.materials, i, { price: x ?? 0 }))} disabled={ro} />
            <div className="flex min-h-11 items-center justify-end text-[13px] text-muted-foreground">
              Сумма&nbsp;<b className="text-foreground tabular-nums">{formatUZS(Math.round(m.qty * m.price))}</b>
            </div>
          </RowCard>
        ))}
        {!ro && (
          <Button tone="ghost" size="sm" icon="plus" className="self-start" onClick={() => setD('materials', [...d.materials, { name: '', qty: 1, unit: '', price: 0 }])}>
            Материал
          </Button>
        )}
      </section>
    </div>
  );
}
