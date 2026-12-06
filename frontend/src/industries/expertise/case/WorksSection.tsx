import { useState } from 'react';
import { NORM_COLUMNS, NORM_COLUMN_LABELS, vehicleParts, type WorkKind } from '@expertise-valuation';
import { formatUZS } from '../../../shared/format';
import { Button, Chips, Field, MoneyInput, formRow } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { ALL_PARTS, PART_ZONES, WORK_KIND_LABELS } from './constants';
import { NumField } from './fields';
import NormPicker from './NormPicker';
import { RowCard, patchAt, removeAt } from './rows';
import type { Draft } from './useCaseDraft';

/**
 * Повреждения и работы: акт осмотра (что повреждено), нормо-час СТО, работы по сборнику норм (снятие, ремонт, геометрия)
 * и окраска с полировкой. Сумма работы с нормо-часами — часы × количество × нормо-час, её считает сервер и экран одинаково.
 */
export default function WorksSection({ draft, ro }: { draft: Draft; ro: boolean }) {
  const { details: d, view, setD } = draft;
  const [picker, setPicker] = useState(false);
  const terms = vehicleParts();
  // Зона части по строке акта: сужает подсказки частей (Перед, Бок, Зад…); по умолчанию — зона уже выбранной части, иначе все
  const [zoneByRow, setZoneByRow] = useState<Record<number, string>>({});
  const zoneOf = (i: number) => zoneByRow[i] ?? terms.parts.find((p) => p.uz === d.damages[i]?.part)?.zone ?? ALL_PARTS;
  // Среднее по СТО, у которых указана ставка: можно одной кнопкой взять нормо-часом
  const rates = d.hourlySources.map((x) => x.rate ?? 0).filter((r) => r > 0);
  const average = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : 0;
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2">
        <b>Акт осмотра: что повреждено</b>
        {d.damages.map((x, i) => (
          <RowCard key={i} label={x.part} disabled={ro} onRemove={() => setD('damages', removeAt(d.damages, i))}>
            {!ro && (
              <div className="col-span-2">
                <Chips scroll value={zoneOf(i)} onChange={(z) => setZoneByRow((c) => ({ ...c, [i]: z }))} options={[{ value: ALL_PARTS, label: 'Все' }, ...PART_ZONES.map((z) => ({ value: z.id as string, label: z.label }))]} />
              </div>
            )}
            <Input type="text" list={`exp-parts-${zoneOf(i)}`} value={x.part} maxLength={255} disabled={ro} placeholder="Часть: капот, бампер…" aria-label="Часть автомобиля" onChange={(e) => setD('damages', patchAt(d.damages, i, { part: e.target.value }))} />
            <Input type="text" list="exp-damages" value={x.damage} maxLength={200} disabled={ro} placeholder="Вид: вмятина, царапина…" aria-label="Вид повреждения" onChange={(e) => setD('damages', patchAt(d.damages, i, { damage: e.target.value }))} />
            <div className="col-span-2">
              <Input type="text" value={x.note ?? ''} maxLength={300} disabled={ro} placeholder="Уточнение (необязательно)" aria-label="Уточнение" onChange={(e) => setD('damages', patchAt(d.damages, i, { note: e.target.value }))} />
            </div>
          </RowCard>
        ))}
        {[ALL_PARTS, ...PART_ZONES.map((z) => z.id as string)].map((zone) => (
          <datalist id={`exp-parts-${zone}`} key={zone}>
            {terms.parts
              .filter((p) => zone === ALL_PARTS || p.zone === zone)
              .map((p) => (
                <option key={p.uz} value={p.uz}>
                  {p.ru}
                </option>
              ))}
          </datalist>
        ))}
        <datalist id="exp-damages">
          {terms.damages.map((p) => (
            <option key={p.uz} value={p.uz}>
              {p.ru}
            </option>
          ))}
        </datalist>
        {!ro && (
          <Button tone="ghost" size="sm" icon="plus" className="self-start" onClick={() => setD('damages', [...d.damages, { part: '', damage: '' }])}>
            Повреждение
          </Button>
        )}
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <b>Нормо-час и сборник норм</b>
        <div className={formRow}>
          <Field label="Нормо-час, сум" hint="Сумма, по которой считаются работы">
            <MoneyInput value={d.hourlyRate} onChange={(x) => setD('hourlyRate', x)} disabled={ro} />
          </Field>
          <Field label="Колонка сборника норм" hint="Пусто — по модели и классу">
            <NativeSelect value={d.normColumn ?? ''} disabled={ro} onChange={(e) => setD('normColumn', (e.target.value || null) as typeof d.normColumn)}>
              <option value="">Автоматически</option>
              {NORM_COLUMNS.map((c) => (
                <option key={c} value={c}>
                  {NORM_COLUMN_LABELS[c]}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-muted-foreground">СТО, по которым определён нормо-час (п. 605.56)</span>
          {d.hourlySources.map((x, i) => (
            <RowCard key={i} label={x.name} disabled={ro} onRemove={() => setD('hourlySources', removeAt(d.hourlySources, i))}>
              <Input type="text" value={x.name} maxLength={150} disabled={ro} placeholder="Название СТО" aria-label="Название СТО" onChange={(e) => setD('hourlySources', patchAt(d.hourlySources, i, { name: e.target.value }))} />
              <MoneyInput value={x.rate} onChange={(r) => setD('hourlySources', patchAt(d.hourlySources, i, { rate: r }))} disabled={ro} />
            </RowCard>
          ))}
          {d.hourlySources.length === 0 && <span className="text-[12px] text-muted-foreground">Не указано — в заключении будет «Samavtotexxizmat», как раньше.</span>}
          {!ro && d.hourlySources.length < 10 && (
            <Button tone="ghost" size="sm" icon="plus" className="self-start" onClick={() => setD('hourlySources', [...d.hourlySources, { name: '', rate: null }])}>
              СТО
            </Button>
          )}
          {average > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[14px]">
              <span>
                Среднее по {rates.length} СТО: <b>{formatUZS(average)}</b>
              </span>
              {!ro && average !== d.hourlyRate && (
                <Button size="sm" tone="ghost" onClick={() => setD('hourlyRate', average)}>
                  Подставить в нормо-час
                </Button>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b>Работы: снятие, замена, ремонт</b>
          {!ro && (
            <Button size="sm" icon="search" onClick={() => setPicker(true)}>
              Из сборника норм
            </Button>
          )}
        </div>
        {view.works.map((w, i) => (
          <RowCard key={i} label={w.name} disabled={ro} onRemove={() => setD('works', removeAt(d.works, i))}>
            <div className="col-span-2">
              <Input type="text" value={w.name} maxLength={1000} disabled={ro} aria-label="Название работы" onChange={(e) => setD('works', patchAt(d.works, i, { name: e.target.value }))} />
            </div>
            <NativeSelect value={w.kind} disabled={ro} aria-label="Вид работы" onChange={(e) => setD('works', patchAt(d.works, i, { kind: e.target.value as WorkKind }))}>
              {(Object.keys(WORK_KIND_LABELS) as WorkKind[]).map((k) => (
                <option key={k} value={k}>
                  {WORK_KIND_LABELS[k]}
                </option>
              ))}
            </NativeSelect>
            <NumField value={w.hours} decimal max={200} disabled={ro} placeholder="Нормо-часы" label="Нормо-часы" onChange={(h) => setD('works', patchAt(d.works, i, { hours: h }))} />
            <NumField value={w.qty} decimal max={1000} disabled={ro} placeholder="Кол-во" label="Количество" onChange={(q) => setD('works', patchAt(d.works, i, { qty: q ?? 1 }))} />
            {w.hours === null ? <MoneyInput value={w.price} onChange={(p) => setD('works', patchAt(d.works, i, { price: p ?? 0 }))} disabled={ro} /> : <div className="flex min-h-11 items-center justify-end font-semibold tabular-nums">{formatUZS(w.price)}</div>}
          </RowCard>
        ))}
        {!ro && (
          <Button tone="ghost" size="sm" icon="plus" className="self-start" onClick={() => setD('works', [...d.works, { name: '', kind: 'repair', hours: null, qty: 1, normN: null, price: 0 }])}>
            Работа вручную
          </Button>
        )}
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <b>Окраска и полировка</b>
        {view.paint.map((p, i) => (
          <RowCard key={i} label={p.name} disabled={ro} onRemove={() => setD('paint', removeAt(d.paint, i))}>
            <div className="col-span-2">
              <Input type="text" value={p.name} maxLength={1000} disabled={ro} aria-label="Деталь" onChange={(e) => setD('paint', patchAt(d.paint, i, { name: e.target.value }))} />
            </div>
            <NumField value={p.paintHours} decimal max={200} disabled={ro} placeholder="Окраска, ч" label="Окраска, нормо-часы" onChange={(h) => setD('paint', patchAt(d.paint, i, { paintHours: h }))} />
            {p.paintHours === null ? <MoneyInput value={p.paintPrice} onChange={(x) => setD('paint', patchAt(d.paint, i, { paintPrice: x ?? 0 }))} disabled={ro} /> : <div className="flex min-h-11 items-center justify-end font-semibold tabular-nums">{formatUZS(p.paintPrice)}</div>}
            <NumField value={p.polishHours} decimal max={200} disabled={ro} placeholder="Полировка, ч" label="Полировка, нормо-часы" onChange={(h) => setD('paint', patchAt(d.paint, i, { polishHours: h }))} />
            {p.polishHours === null ? <MoneyInput value={p.polishPrice} onChange={(x) => setD('paint', patchAt(d.paint, i, { polishPrice: x ?? 0 }))} disabled={ro} /> : <div className="flex min-h-11 items-center justify-end font-semibold tabular-nums">{formatUZS(p.polishPrice)}</div>}
          </RowCard>
        ))}
        {!ro && (
          <Button tone="ghost" size="sm" icon="plus" className="self-start" onClick={() => setD('paint', [...d.paint, { name: '', paintHours: null, polishHours: null, paintPrice: 0, polishPrice: 0 }])}>
            Окраска вручную
          </Button>
        )}
      </section>
      {picker && <NormPicker draft={draft} onClose={() => setPicker(false)} />}
    </div>
  );
}
