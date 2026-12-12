/** @jsxImportSource solid-js */
import { For, Index, Show } from 'solid-js';
import { CONDITION_SCALE, carModelInfo, minAnalogs, suggestCarClass, type CaseDetails } from '@expertise-valuation';
import { formatDate, formatNumber, formatUZS } from '../../../shared/format';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Field, MoneyInput, Segmented, Switch, formRow, lineLabel, lineRow, lineStack, lineValue } from '../../../solid/shared/ui';
import { BARGAIN_OPTIONS, CAR_CLASS_OPTIONS, CONDITION_OPTIONS, REGION_OPTIONS, USAGE_OPTIONS } from './constants';
import { NumField } from './fields.solid';
import type { Draft } from './caseDraft';

type Analog = CaseDetails['analogs'][number];

/**
 * Оценка по MBS-15: аналоги и цена нового, класс, регион и эксплуатация, факторы износа. Ниже — что получилось:
 * возраст, средний пробег, рыночная стоимость, износ автомобиля и запчастей — те же формулы, что считает сервер.
 */
export default function ValuationSection(props: { draft: Draft; ro: boolean; receivedOn: string }) {
  const d = () => props.draft.details();
  const { setD } = props.draft;
  const model = () => props.draft.basics().carModel;
  const suggested = () => suggestCarClass(model());
  // Модель из списка: класс, длина кузова и сборка подставляются одной кнопкой (как по умолчанию в AvtoExpert Pro)
  const modelToApply = () => {
    const info = carModelInfo(model());
    return info !== null && (d().carClass !== info.carClass || d().carLengthM !== info.lengthM || d().isLocal !== info.isLocal) ? info : null;
  };
  const v = () => props.draft.totals().valuation;
  const stopped = () => d().productionStatus === 'Снят с производства';
  const needed = () => minAnalogs(stopped(), d().isLocal !== false);
  const analogs = () => [0, 1, 2].map((i): Analog => d().analogs[i] ?? { mileage: null, price: null, source: '' });
  const setAnalog = (i: number, patch: Partial<Analog>) => {
    const next = analogs().map((a, j) => (j === i ? { ...a, ...patch } : a));
    while (next.length && next[next.length - 1].price === null && next[next.length - 1].mileage === null && !next[next.length - 1].source) next.pop();
    setD('analogs', next);
  };
  const manualOptions = () => CONDITION_OPTIONS.filter((o) => (v().physical?.pct ?? 0) > (CONDITION_SCALE[o.value][0] ?? 0));
  const linkBtn = 'min-h-10 lg:min-h-9 cursor-pointer self-start text-left text-[13px] text-primary';
  return (
    <div class="flex flex-col gap-3">
      <div class={formRow}>
        <Field label="Дата оценки" hint={`Пусто — дата приёма дела, ${formatDate(props.receivedOn)}`}>
          <Input type="date" value={d().valuationOn ?? ''} disabled={props.ro} onInput={(e) => setD('valuationOn', e.currentTarget.value || null)} />
        </Field>
        <Field label="Производство модели">
          <Segmented
            block
            value={(d().productionStatus || 'В производстве') as 'В производстве' | 'Снят с производства'}
            onChange={(x) => !props.ro && setD('productionStatus', x)}
            options={[
              { value: 'В производстве', label: 'Выпускается' },
              { value: 'Снят с производства', label: 'Снята' },
            ]}
          />
        </Field>
      </div>
      <Show when={stopped()}>
        <Field label="Год снятия с производства">
          <NumField value={d().productionStopYear} onChange={(x) => setD('productionStopYear', x)} max={2100} disabled={props.ro} />
        </Field>
      </Show>
      <div class={formRow}>
        <Field label="Класс автомобиля" hint={suggested() && !d().carClass ? undefined : 'Определяет износ в год (прил. 8)'}>
          <NativeSelect value={d().carClass ?? ''} disabled={props.ro} onChange={(e) => setD('carClass', (e.currentTarget.value || null) as CaseDetails['carClass'])}>
            <option value="">Не выбран</option>
            <For each={CAR_CLASS_OPTIONS}>{(o) => <option value={o.value}>{o.label}</option>}</For>
          </NativeSelect>
          <Show when={!props.ro && modelToApply()}>
            {(m) => (
              <button
                type="button"
                class={linkBtn}
                onClick={() => {
                  setD('carClass', m().carClass);
                  setD('carLengthM', m().lengthM);
                  setD('isLocal', m().isLocal);
                }}
              >
                По модели «{m().name}»: класс {m().carClass}, длина {String(m().lengthM).replace('.', ',')} м, {m().isLocal ? 'местная сборка' : 'импорт'}. Подставить
              </button>
            )}
          </Show>
          <Show when={!props.ro && !modelToApply() && suggested() && d().carClass !== suggested()}>
            <button type="button" class={linkBtn} onClick={() => setD('carClass', suggested())}>
              По модели «{model()}» похоже на класс {suggested()}. Поставить
            </button>
          </Show>
        </Field>
        <Field label="Длина кузова, м" hint="Для среднего пробега (прил. 9)">
          <NumField value={d().carLengthM} onChange={(x) => setD('carLengthM', x)} decimal max={12} disabled={props.ro} placeholder="4,48" />
        </Field>
      </div>
      <div class={formRow}>
        <Field label="Регион эксплуатации">
          <NativeSelect value={d().regionType ?? ''} disabled={props.ro} onChange={(e) => setD('regionType', (e.currentTarget.value || null) as CaseDetails['regionType'])}>
            <option value="">По умолчанию (Самарканд)</option>
            <For each={REGION_OPTIONS}>{(o) => <option value={o.value}>{o.label}</option>}</For>
          </NativeSelect>
        </Field>
        <Field label="Кто эксплуатирует">
          <NativeSelect value={d().usageType ?? ''} disabled={props.ro} onChange={(e) => setD('usageType', (e.currentTarget.value || null) as CaseDetails['usageType'])}>
            <option value="">Физическое лицо</option>
            <For each={USAGE_OPTIONS}>{(o) => <option value={o.value}>{o.label}</option>}</For>
          </NativeSelect>
        </Field>
      </div>
      <Switch checked={d().isLocal !== false} onChange={(x) => setD('isLocal', x)} disabled={props.ro} label="Местного производства (GM Uzbekistan, UzAuto)" description="Иначе — импорт: влияет на средний пробег и число аналогов" />

      <section class="flex flex-col gap-2 border-t border-border pt-3">
        <b>
          Аналоги на рынке{' '}
          <Show when={needed() > 0}>
            <span class="font-normal text-muted-foreground">— нужно не меньше {needed()}</span>
          </Show>
        </b>
        <Index each={analogs()}>
          {(a, i) => (
            <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-2">
              <Field label={`Аналог ${i + 1}: пробег, км`}>
                <NumField value={a().mileage} onChange={(x) => setAnalog(i, { mileage: x })} max={2_000_000} disabled={props.ro} />
              </Field>
              <Field label="Цена, сум">
                <MoneyInput value={a().price} onChange={(x) => setAnalog(i, { price: x })} disabled={props.ro} />
              </Field>
              <div class="col-span-2">
                <Input type="text" value={a().source} maxLength={500} disabled={props.ro} placeholder="Источник: ссылка или площадка" aria-label={`Источник аналога ${i + 1}`} onInput={(e) => setAnalog(i, { source: e.currentTarget.value })} />
              </div>
            </div>
          )}
        </Index>
        <div class={formRow}>
          <Field label="Коэффициент торга, %">
            <NativeSelect value={d().bargainPct ?? ''} disabled={props.ro} onChange={(e) => setD('bargainPct', e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
              <option value="">Не применять (100%)</option>
              <For each={BARGAIN_OPTIONS}>{(p) => <option value={p}>{p}%</option>}</For>
            </NativeSelect>
          </Field>
          <Show when={!stopped()}>
            <Field label="Цена нового, сум" hint="Для выпускаемой модели — износ по ценам">
              <MoneyInput value={d().factoryPrice} onChange={(x) => setD('factoryPrice', x)} disabled={props.ro} />
            </Field>
          </Show>
        </div>
      </section>

      <section class="flex flex-col gap-2 border-t border-border pt-3">
        <b>Факторы износа</b>
        <Switch checked={d().partsDiscontinued === true} onChange={(x) => setD('partsDiscontinued', x)} disabled={props.ro} label="Выпуск запчастей прекращён" description="+20% функционального износа (М2)" />
        <Switch checked={d().priorAccidents === true} onChange={(x) => setD('priorAccidents', x)} disabled={props.ro} label="Раньше попадал в ДТП" description="+5% (М3)" />
        <Switch checked={d().manyOwners === true} onChange={(x) => setD('manyOwners', x)} disabled={props.ro} label="Больше трёх владельцев по документам" description="+5% (М4)" />
        <Field label="Экономический износ, %" hint="От 0 до 20% (п. 66)">
          <NumField value={d().economicWearPct} onChange={(x) => setD('economicWearPct', x)} decimal max={20} disabled={props.ro} />
        </Field>
        <Show when={v().manualAllowed}>
          <div class={formRow}>
            <Field label="Корректировка износа, %" hint="Расчёт выше 50% — эксперт вправе скорректировать (п. 68)">
              <NumField value={d().manualWearPct} onChange={(x) => setD('manualWearPct', x)} decimal max={100} disabled={props.ro} />
            </Field>
            <Field label="Состояние (прил. 10)">
              <NativeSelect value={d().wearCondition ?? ''} disabled={props.ro} onChange={(e) => setD('wearCondition', (e.currentTarget.value || null) as CaseDetails['wearCondition'])}>
                <option value="">Не выбрано</option>
                <For each={manualOptions()}>{(o) => <option value={o.value}>{o.label}</option>}</For>
              </NativeSelect>
            </Field>
          </div>
        </Show>
      </section>

      <section class="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-2 p-3.5">
        <b>Что получилось</b>
        <div class={lineStack}>
          <div {...lineRow()}>
            <span class={lineLabel}>Возраст</span>
            <span class={lineValue}>{v().ageYears} лет</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>Средний пробег в год</span>
            <span class={lineValue}>{formatNumber(v().avgAnnualMileageK * 1000)} км</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>
              Пробег по методике<small>если одометр неисправен</small>
            </span>
            <span class={lineValue}>{formatNumber(v().mileageByMethodKm)} км</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>Средняя цена аналогов</span>
            <span class={lineValue}>{v().market.averagePrice === null ? '—' : formatUZS(v().market.averagePrice!)}</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>Рыночная стоимость</span>
            <span class={lineValue}>{v().market.marketPrice === null ? '—' : formatUZS(v().market.marketPrice!)}</span>
          </div>
          <Show when={v().physical}>
            {(p) => (
              <div {...lineRow()}>
                <span class={lineLabel}>
                  Физический износ<small>расчёт{p().capped ? ', предел 90%' : ''}</small>
                </span>
                <span class={lineValue}>{p().pct}%</span>
              </div>
            )}
          </Show>
          <Show when={stopped()}>
            <div {...lineRow()}>
              <span class={lineLabel}>Функциональный износ</span>
              <span class={lineValue}>{v().functional.pct}%</span>
            </div>
          </Show>
          <div {...lineRow()}>
            <span class={lineLabel}>
              Износ автомобиля<small>{v().wearMethod === 'price' ? 'по ценам' : v().wearMethod === 'combined' ? 'накопленный' : 'не определён'}</small>
            </span>
            <span class={lineValue}>{v().vehicleWearPct === null ? '—' : `${v().vehicleWearPct}%`}</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>Износ запчастей</span>
            <span class={lineValue}>{v().partsWearPct}%</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>Надбавка к нормам времени</span>
            <span class={lineValue}>{v().laborMarkupPct}%</span>
          </div>
        </div>
      </section>
    </div>
  );
}
