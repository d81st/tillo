/** @jsxImportSource solid-js */
import { createSignal, For, Index, Show } from 'solid-js';
import { NORM_COLUMNS, NORM_COLUMN_LABELS, vehicleParts, type CaseDetails, type WorkKind } from '@expertise-valuation';
import { formatUZS } from '../../../shared/format';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Button, Chips, Field, MoneyInput, formRow } from '../../../solid/shared/ui';
import { ALL_PARTS, PART_ZONES, WORK_KIND_LABELS } from './constants';
import { patchAt, removeAt } from './draft.rules';
import { NumField, RowCard } from './fields.solid';
import NormPicker from './NormPicker.solid';
import type { Draft } from './caseDraft';

const ZONE_OPTIONS = [{ value: ALL_PARTS as string, label: 'Все' }, ...PART_ZONES.map((z) => ({ value: z.id as string, label: z.label }))];
const priced = 'flex min-h-11 items-center justify-end font-semibold tabular-nums';

/**
 * Повреждения и работы: акт осмотра (что повреждено), нормо-час СТО, работы по сборнику норм (снятие, ремонт, геометрия)
 * и окраска с полировкой. Сумма работы с нормо-часами — часы × количество × нормо-час, её считают сервер и экран одинаково.
 * Строки — по месту (Index): правка в строке не пересоздаёт поля, курсор остаётся на месте.
 */
export default function WorksSection(props: { draft: Draft; ro: boolean }) {
  const d = () => props.draft.details();
  const view = () => props.draft.view();
  const { setD } = props.draft;
  const [picker, setPicker] = createSignal(false);
  const terms = vehicleParts();
  // Зона части по строке акта: сужает подсказки частей (Перед, Бок, Зад…); по умолчанию — зона уже выбранной части, иначе все
  const [zoneByRow, setZoneByRow] = createSignal<Record<number, string>>({});
  const zoneOf = (i: number) => zoneByRow()[i] ?? terms.parts.find((p) => p.uz === d().damages[i]?.part)?.zone ?? ALL_PARTS;
  // Среднее по СТО, у которых указана ставка: можно одной кнопкой взять нормо-часом
  const rates = () => d().hourlySources.map((x) => x.rate ?? 0).filter((r) => r > 0);
  const average = () => (rates().length ? Math.round(rates().reduce((a, b) => a + b, 0) / rates().length) : 0);
  const patch = <K extends 'damages' | 'hourlySources' | 'works' | 'paint'>(key: K, i: number, p: Partial<CaseDetails[K][number]>) => setD(key, patchAt(d()[key] as CaseDetails[K][number][], i, p) as CaseDetails[K]);
  return (
    <div class="flex flex-col gap-4">
      <section class="flex flex-col gap-2">
        <b>Акт осмотра: что повреждено</b>
        <Index each={d().damages}>
          {(x, i) => (
            <RowCard label={x().part} disabled={props.ro} onRemove={() => setD('damages', removeAt(d().damages, i))}>
              <Show when={!props.ro}>
                <div class="col-span-2">
                  <Chips scroll value={zoneOf(i)} onChange={(z) => setZoneByRow((c) => ({ ...c, [i]: z }))} options={ZONE_OPTIONS} />
                </div>
              </Show>
              <Input type="text" list={`exp-parts-${zoneOf(i)}`} value={x().part} maxLength={255} disabled={props.ro} placeholder="Часть: капот, бампер…" aria-label="Часть автомобиля" onInput={(e) => patch('damages', i, { part: e.currentTarget.value })} />
              <Input type="text" list="exp-damages" value={x().damage} maxLength={200} disabled={props.ro} placeholder="Вид: вмятина, царапина…" aria-label="Вид повреждения" onInput={(e) => patch('damages', i, { damage: e.currentTarget.value })} />
              <div class="col-span-2">
                <Input type="text" value={x().note ?? ''} maxLength={300} disabled={props.ro} placeholder="Уточнение (необязательно)" aria-label="Уточнение" onInput={(e) => patch('damages', i, { note: e.currentTarget.value })} />
              </div>
            </RowCard>
          )}
        </Index>
        <For each={ZONE_OPTIONS}>
          {(zone) => (
            <datalist id={`exp-parts-${zone.value}`}>
              <For each={terms.parts.filter((p) => zone.value === ALL_PARTS || p.zone === zone.value)}>{(p) => <option value={p.uz}>{p.ru}</option>}</For>
            </datalist>
          )}
        </For>
        <datalist id="exp-damages">
          <For each={terms.damages}>{(p) => <option value={p.uz}>{p.ru}</option>}</For>
        </datalist>
        <Show when={!props.ro}>
          <Button tone="ghost" size="sm" icon="plus" class="self-start" onClick={() => setD('damages', [...d().damages, { part: '', damage: '' }])}>
            Повреждение
          </Button>
        </Show>
      </section>

      <section class="flex flex-col gap-2 border-t border-border pt-3">
        <b>Нормо-час и сборник норм</b>
        <div class={formRow}>
          <Field label="Нормо-час, сум" hint="Сумма, по которой считаются работы">
            <MoneyInput value={d().hourlyRate} onChange={(x) => setD('hourlyRate', x)} disabled={props.ro} />
          </Field>
          <Field label="Колонка сборника норм" hint="Пусто — по модели и классу">
            <NativeSelect value={d().normColumn ?? ''} disabled={props.ro} onChange={(e) => setD('normColumn', (e.currentTarget.value || null) as CaseDetails['normColumn'])}>
              <option value="">Автоматически</option>
              <For each={NORM_COLUMNS}>{(c) => <option value={c}>{NORM_COLUMN_LABELS[c]}</option>}</For>
            </NativeSelect>
          </Field>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-[13px] text-muted-foreground">СТО, по которым определён нормо-час (п. 605.56)</span>
          <Index each={d().hourlySources}>
            {(x, i) => (
              <RowCard label={x().name} disabled={props.ro} onRemove={() => setD('hourlySources', removeAt(d().hourlySources, i))}>
                <Input type="text" value={x().name} maxLength={150} disabled={props.ro} placeholder="Название СТО" aria-label="Название СТО" onInput={(e) => patch('hourlySources', i, { name: e.currentTarget.value })} />
                <MoneyInput value={x().rate} onChange={(r) => patch('hourlySources', i, { rate: r })} disabled={props.ro} />
              </RowCard>
            )}
          </Index>
          <Show when={d().hourlySources.length === 0}>
            <span class="text-[12px] text-muted-foreground">Не указано — в заключении будет «Samavtotexxizmat», как раньше.</span>
          </Show>
          <Show when={!props.ro && d().hourlySources.length < 10}>
            <Button tone="ghost" size="sm" icon="plus" class="self-start" onClick={() => setD('hourlySources', [...d().hourlySources, { name: '', rate: null }])}>
              СТО
            </Button>
          </Show>
          <Show when={average() > 0}>
            <div class="flex flex-wrap items-center gap-2 text-[14px]">
              <span>
                Среднее по {rates().length} СТО: <b>{formatUZS(average())}</b>
              </span>
              <Show when={!props.ro && average() !== d().hourlyRate}>
                <Button size="sm" tone="ghost" onClick={() => setD('hourlyRate', average())}>
                  Подставить в нормо-час
                </Button>
              </Show>
            </div>
          </Show>
        </div>
      </section>

      <section class="flex flex-col gap-2 border-t border-border pt-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <b>Работы: снятие, замена, ремонт</b>
          <Show when={!props.ro}>
            <Button size="sm" icon="search" onClick={() => setPicker(true)}>
              Из сборника норм
            </Button>
          </Show>
        </div>
        <Index each={view().works}>
          {(w, i) => (
            <RowCard label={w().name} disabled={props.ro} onRemove={() => setD('works', removeAt(d().works, i))}>
              <div class="col-span-2">
                <Input type="text" value={w().name} maxLength={1000} disabled={props.ro} aria-label="Название работы" onInput={(e) => patch('works', i, { name: e.currentTarget.value })} />
              </div>
              <NativeSelect value={w().kind} disabled={props.ro} aria-label="Вид работы" onChange={(e) => patch('works', i, { kind: e.currentTarget.value as WorkKind })}>
                <For each={Object.keys(WORK_KIND_LABELS) as WorkKind[]}>{(k) => <option value={k}>{WORK_KIND_LABELS[k]}</option>}</For>
              </NativeSelect>
              <NumField value={w().hours} decimal max={200} disabled={props.ro} placeholder="Нормо-часы" label="Нормо-часы" onChange={(h) => patch('works', i, { hours: h })} />
              <NumField value={w().qty} decimal max={1000} disabled={props.ro} placeholder="Кол-во" label="Количество" onChange={(q) => patch('works', i, { qty: q ?? 1 })} />
              <Show when={w().hours === null} fallback={<div class={priced}>{formatUZS(w().price)}</div>}>
                <MoneyInput value={w().price} onChange={(p) => patch('works', i, { price: p ?? 0 })} disabled={props.ro} />
              </Show>
            </RowCard>
          )}
        </Index>
        <Show when={!props.ro}>
          <Button tone="ghost" size="sm" icon="plus" class="self-start" onClick={() => setD('works', [...d().works, { name: '', kind: 'repair', hours: null, qty: 1, normN: null, price: 0 }])}>
            Работа вручную
          </Button>
        </Show>
      </section>

      <section class="flex flex-col gap-2 border-t border-border pt-3">
        <b>Окраска и полировка</b>
        <Index each={view().paint}>
          {(p, i) => (
            <RowCard label={p().name} disabled={props.ro} onRemove={() => setD('paint', removeAt(d().paint, i))}>
              <div class="col-span-2">
                <Input type="text" value={p().name} maxLength={1000} disabled={props.ro} aria-label="Деталь" onInput={(e) => patch('paint', i, { name: e.currentTarget.value })} />
              </div>
              <NumField value={p().paintHours} decimal max={200} disabled={props.ro} placeholder="Окраска, ч" label="Окраска, нормо-часы" onChange={(h) => patch('paint', i, { paintHours: h })} />
              <Show when={p().paintHours === null} fallback={<div class={priced}>{formatUZS(p().paintPrice)}</div>}>
                <MoneyInput value={p().paintPrice} onChange={(x) => patch('paint', i, { paintPrice: x ?? 0 })} disabled={props.ro} />
              </Show>
              <NumField value={p().polishHours} decimal max={200} disabled={props.ro} placeholder="Полировка, ч" label="Полировка, нормо-часы" onChange={(h) => patch('paint', i, { polishHours: h })} />
              <Show when={p().polishHours === null} fallback={<div class={priced}>{formatUZS(p().polishPrice)}</div>}>
                <MoneyInput value={p().polishPrice} onChange={(x) => patch('paint', i, { polishPrice: x ?? 0 })} disabled={props.ro} />
              </Show>
            </RowCard>
          )}
        </Index>
        <Show when={!props.ro}>
          <Button tone="ghost" size="sm" icon="plus" class="self-start" onClick={() => setD('paint', [...d().paint, { name: '', paintHours: null, polishHours: null, paintPrice: 0, polishPrice: 0 }])}>
            Окраска вручную
          </Button>
        </Show>
      </section>
      <Show when={picker()}>
        <NormPicker draft={props.draft} onClose={() => setPicker(false)} />
      </Show>
    </div>
  );
}
