import { CONDITION_SCALE, carModelInfo, minAnalogs, suggestCarClass } from '@expertise-valuation';
import { formatDate, formatNumber, formatUZS } from '../../../shared/format';
import { Field, MoneyInput, Segmented, Switch, formRow, lineLabel, lineRow, lineStack, lineValue } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { BARGAIN_OPTIONS, CAR_CLASS_OPTIONS, CONDITION_OPTIONS, REGION_OPTIONS, USAGE_OPTIONS } from './constants';
import { NumField } from './fields';
import type { Draft } from './useCaseDraft';

/**
 * Оценка по MBS-15: аналоги и цена нового, класс, регион и эксплуатация, факторы износа. Справа/ниже — что получилось:
 * возраст, средний пробег, рыночная стоимость, износ автомобиля и запчастей — те же формулы, что считает сервер.
 */
export default function ValuationSection({ draft, ro, receivedOn }: { draft: Draft; ro: boolean; receivedOn: string }) {
  const { details: d, totals, setD } = draft;
  const suggested = suggestCarClass(draft.basics.carModel);
  // Модель из списка: класс, длина кузова и сборка подставляются одной кнопкой (как по умолчанию в AvtoExpert Pro)
  const info = carModelInfo(draft.basics.carModel);
  const modelToApply = info !== null && (d.carClass !== info.carClass || d.carLengthM !== info.lengthM || d.isLocal !== info.isLocal) ? info : null;
  const v = totals.valuation;
  const stopped = d.productionStatus === 'Снят с производства';
  const needed = minAnalogs(stopped, d.isLocal !== false);
  const analogs = [0, 1, 2].map((i) => d.analogs[i] ?? { mileage: null, price: null, source: '' });
  const setAnalog = (i: number, patch: Partial<(typeof analogs)[number]>) => {
    const next = analogs.map((a, j) => (j === i ? { ...a, ...patch } : a));
    while (next.length && next[next.length - 1].price === null && next[next.length - 1].mileage === null && !next[next.length - 1].source) next.pop();
    setD('analogs', next);
  };
  const manualOptions = CONDITION_OPTIONS.filter((o) => (v.physical?.pct ?? 0) > (CONDITION_SCALE[o.value][0] ?? 0));
  return (
    <div className="flex flex-col gap-3">
      <div className={formRow}>
        <Field label="Дата оценки" hint={`Пусто — дата приёма дела, ${formatDate(receivedOn)}`}>
          <Input type="date" value={d.valuationOn ?? ''} disabled={ro} onChange={(e) => setD('valuationOn', e.target.value || null)} />
        </Field>
        <Field label="Производство модели">
          <Segmented block value={(d.productionStatus || 'В производстве') as 'В производстве' | 'Снят с производства'} onChange={(x) => !ro && setD('productionStatus', x)} options={[{ value: 'В производстве', label: 'Выпускается' }, { value: 'Снят с производства', label: 'Снята' }]} />
        </Field>
      </div>
      {stopped && (
        <Field label="Год снятия с производства">
          <NumField value={d.productionStopYear} onChange={(v2) => setD('productionStopYear', v2)} max={2100} disabled={ro} />
        </Field>
      )}
      <div className={formRow}>
        <Field label="Класс автомобиля" hint={suggested && !d.carClass ? undefined : 'Определяет износ в год (прил. 8)'}>
          <NativeSelect value={d.carClass ?? ''} disabled={ro} onChange={(e) => setD('carClass', (e.target.value || null) as typeof d.carClass)}>
            <option value="">Не выбран</option>
            {CAR_CLASS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
          {!ro && modelToApply && (
            <button
              type="button"
              className="min-h-10 lg:min-h-9 cursor-pointer self-start text-left text-[13px] text-primary"
              onClick={() => {
                setD('carClass', modelToApply.carClass);
                setD('carLengthM', modelToApply.lengthM);
                setD('isLocal', modelToApply.isLocal);
              }}
            >
              По модели «{modelToApply.name}»: класс {modelToApply.carClass}, длина {String(modelToApply.lengthM).replace('.', ',')} м, {modelToApply.isLocal ? 'местная сборка' : 'импорт'}. Подставить
            </button>
          )}
          {!ro && !modelToApply && suggested && d.carClass !== suggested && (
            <button type="button" className="min-h-10 lg:min-h-9 cursor-pointer self-start text-left text-[13px] text-primary" onClick={() => setD('carClass', suggested)}>
              По модели «{draft.basics.carModel}» похоже на класс {suggested}. Поставить
            </button>
          )}
        </Field>
        <Field label="Длина кузова, м" hint="Для среднего пробега (прил. 9)">
          <NumField value={d.carLengthM} onChange={(v2) => setD('carLengthM', v2)} decimal max={12} disabled={ro} placeholder="4,48" />
        </Field>
      </div>
      <div className={formRow}>
        <Field label="Регион эксплуатации">
          <NativeSelect value={d.regionType ?? ''} disabled={ro} onChange={(e) => setD('regionType', (e.target.value || null) as typeof d.regionType)}>
            <option value="">По умолчанию (Самарканд)</option>
            {REGION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Кто эксплуатирует">
          <NativeSelect value={d.usageType ?? ''} disabled={ro} onChange={(e) => setD('usageType', (e.target.value || null) as typeof d.usageType)}>
            <option value="">Физическое лицо</option>
            {USAGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Switch checked={d.isLocal !== false} onChange={(x) => setD('isLocal', x)} disabled={ro} label="Местного производства (GM Uzbekistan, UzAuto)" description="Иначе — импорт: влияет на средний пробег и число аналогов" />

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <b>Аналоги на рынке {needed > 0 && <span className="font-normal text-muted-foreground">— нужно не меньше {needed}</span>}</b>
        {analogs.map((a, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-2">
            <Field label={`Аналог ${i + 1}: пробег, км`}>
              <NumField value={a.mileage} onChange={(x) => setAnalog(i, { mileage: x })} max={2_000_000} disabled={ro} />
            </Field>
            <Field label="Цена, сум">
              <MoneyInput value={a.price} onChange={(x) => setAnalog(i, { price: x })} disabled={ro} />
            </Field>
            <div className="col-span-2">
              <Input type="text" value={a.source} maxLength={500} disabled={ro} placeholder="Источник: ссылка или площадка" aria-label={`Источник аналога ${i + 1}`} onChange={(e) => setAnalog(i, { source: e.target.value })} />
            </div>
          </div>
        ))}
        <div className={formRow}>
          <Field label="Коэффициент торга, %">
            <NativeSelect value={d.bargainPct ?? ''} disabled={ro} onChange={(e) => setD('bargainPct', e.target.value ? Number(e.target.value) : null)}>
              <option value="">Не применять (100%)</option>
              {BARGAIN_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  {p}%
                </option>
              ))}
            </NativeSelect>
          </Field>
          {!stopped && (
            <Field label="Цена нового, сум" hint="Для выпускаемой модели — износ по ценам">
              <MoneyInput value={d.factoryPrice} onChange={(x) => setD('factoryPrice', x)} disabled={ro} />
            </Field>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <b>Факторы износа</b>
        <Switch checked={d.partsDiscontinued === true} onChange={(x) => setD('partsDiscontinued', x)} disabled={ro} label="Выпуск запчастей прекращён" description="+20% функционального износа (М2)" />
        <Switch checked={d.priorAccidents === true} onChange={(x) => setD('priorAccidents', x)} disabled={ro} label="Раньше попадал в ДТП" description="+5% (М3)" />
        <Switch checked={d.manyOwners === true} onChange={(x) => setD('manyOwners', x)} disabled={ro} label="Больше трёх владельцев по документам" description="+5% (М4)" />
        <Field label="Экономический износ, %" hint="От 0 до 20% (п. 66)">
          <NumField value={d.economicWearPct} onChange={(x) => setD('economicWearPct', x)} decimal max={20} disabled={ro} />
        </Field>
        {v.manualAllowed && (
          <div className={formRow}>
            <Field label="Корректировка износа, %" hint="Расчёт выше 50% — эксперт вправе скорректировать (п. 68)">
              <NumField value={d.manualWearPct} onChange={(x) => setD('manualWearPct', x)} decimal max={100} disabled={ro} />
            </Field>
            <Field label="Состояние (прил. 10)">
              <NativeSelect value={d.wearCondition ?? ''} disabled={ro} onChange={(e) => setD('wearCondition', (e.target.value || null) as typeof d.wearCondition)}>
                <option value="">Не выбрано</option>
                {manualOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-2 p-3.5">
        <b>Что получилось</b>
        <div className={lineStack}>
          <div {...lineRow()}><span className={lineLabel}>Возраст</span><span className={lineValue}>{v.ageYears} лет</span></div>
          <div {...lineRow()}><span className={lineLabel}>Средний пробег в год</span><span className={lineValue}>{formatNumber(v.avgAnnualMileageK * 1000)} км</span></div>
          <div {...lineRow()}><span className={lineLabel}>Пробег по методике<small>если одометр неисправен</small></span><span className={lineValue}>{formatNumber(v.mileageByMethodKm)} км</span></div>
          <div {...lineRow()}><span className={lineLabel}>Средняя цена аналогов</span><span className={lineValue}>{v.market.averagePrice === null ? '—' : formatUZS(v.market.averagePrice)}</span></div>
          <div {...lineRow()}><span className={lineLabel}>Рыночная стоимость</span><span className={lineValue}>{v.market.marketPrice === null ? '—' : formatUZS(v.market.marketPrice)}</span></div>
          {v.physical && <div {...lineRow()}><span className={lineLabel}>Физический износ<small>расчёт{v.physical.capped ? ', предел 90%' : ''}</small></span><span className={lineValue}>{v.physical.pct}%</span></div>}
          {stopped && <div {...lineRow()}><span className={lineLabel}>Функциональный износ</span><span className={lineValue}>{v.functional.pct}%</span></div>}
          <div {...lineRow()}><span className={lineLabel}>Износ автомобиля<small>{v.wearMethod === 'price' ? 'по ценам' : v.wearMethod === 'combined' ? 'накопленный' : 'не определён'}</small></span><span className={lineValue}>{v.vehicleWearPct === null ? '—' : `${v.vehicleWearPct}%`}</span></div>
          <div {...lineRow()}><span className={lineLabel}>Износ запчастей</span><span className={lineValue}>{v.partsWearPct}%</span></div>
          <div {...lineRow()}><span className={lineLabel}>Надбавка к нормам времени</span><span className={lineValue}>{v.laborMarkupPct}%</span></div>
        </div>
      </section>
    </div>
  );
}
