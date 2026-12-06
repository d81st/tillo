import { zodResolver } from '@hookform/resolvers/zod';
import { memo } from 'react';
import {
  type Control,
  type UseFormSetValue,
  useFieldArray,
  useForm,
  useWatch,
} from 'react-hook-form';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type Step4FormData, step4Schema } from '@/features/reports/schema/step4.schema';
import { notify } from '@/shared/notifications/notify';
import { type NormItem, referenceService } from '../api/referenceApi';
import { useStepErrorFeedback } from '../hooks/useStepErrorFeedback';
import { useValidationSync } from '../hooks/useValidationSync';
import {
  calcGrandTotal,
  calcMaterialsTotal,
  calcPaintWorksTotal,
  calcRepairWorksTotal,
  calcSparePartsTotal,
} from '../lib/calculations';
import { valuationFromForm } from '../lib/formValuation';
import {
  NORM_COLUMN_LABELS,
  NORM_COLUMNS,
  type NormColumn,
  WORK_KIND_LABELS,
  WORK_KINDS,
  workAmount,
} from '../lib/works';
import { useFormStore } from '../model/useFormStore';
import { DamagesSection } from './DamagesSection';
import { FormStoreSync, IsolatedNumberField, IsolatedTextField } from './fields/isolated-fields';
import { NormPicker, normTitle, useNorms } from './NormPicker';
import { SparePartNameField } from './SparePartNameField';
import { TotalLossWarning } from './TotalLossWarning';
import { TqySection } from './TqySection';

const EMPTY_STEP4: Step4FormData = {
  hourly_rate: 0,
  norm_column: null,
  tqy: null,
  damages: [],
  repair_works: [],
  paint_works: [],
  spare_parts: [],
  materials: [],
};

/** Значение Select для «колонка по модели» (Radix не допускает пустое значение). */
const AUTO_COLUMN = 'auto';

const sum = (n: number) => n.toLocaleString('ru-RU');

/**
 * Cost totals, isolated into a memoized subtree subscribed only to the rate and
 * the four collection arrays, so editing a row does not re-render the others.
 */
const Step4Totals = memo(function Step4Totals({ control }: { control: Control<Step4FormData> }) {
  const step1 = useFormStore((s) => s.step1);
  const step2 = useFormStore((s) => s.step2);
  const step3 = useFormStore((s) => s.step3);
  const valuation = valuationFromForm(step1, step2, step3);
  const [rate, repairWorks, paintWorks, spareParts, materials] = useWatch({
    control,
    name: ['hourly_rate', 'repair_works', 'paint_works', 'spare_parts', 'materials'],
  });

  const hasRows =
    (repairWorks?.length ?? 0) +
      (paintWorks?.length ?? 0) +
      (spareParts?.length ?? 0) +
      (materials?.length ?? 0) >
    0;

  if (!hasRows) {
    return null;
  }

  const totals = calcGrandTotal({
    hourlyRate: rate ?? 0,
    repairWorks: repairWorks ?? [],
    paintWorks: paintWorks ?? [],
    spareParts: spareParts ?? [],
    materials: materials ?? [],
    partsWearPct: valuation?.partsWearPct ?? 0,
    laborMarkupPct: valuation?.laborMarkupPct ?? 0,
  });

  return (
    <div className="bg-muted/40 border border-border rounded-lg p-4 grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
      <TotalLossWarning
        repairCost={totals.totalWorks + totals.totalSparePartsWithWear + totals.totalMaterials}
        marketPrice={valuation?.market.marketPrice}
      />
      <div>
        <span className="text-muted-foreground">Работы:</span>{' '}
        <strong>{sum(calcRepairWorksTotal(repairWorks ?? [], rate ?? 0))}</strong>
      </div>
      <div>
        <span className="text-muted-foreground">Окраска:</span>{' '}
        <strong>{sum(calcPaintWorksTotal(paintWorks ?? [], rate ?? 0))}</strong>
      </div>
      <div>
        <span className="text-muted-foreground">Запчасти:</span>{' '}
        <strong>{sum(calcSparePartsTotal(spareParts ?? []))}</strong>
      </div>
      <div>
        <span className="text-muted-foreground">Материалы:</span>{' '}
        <strong>{sum(calcMaterialsTotal(materials ?? []))}</strong>
      </div>
    </div>
  );
});

function SumBox({ value }: { value: number }) {
  return (
    <div className="space-y-2">
      <span className="text-sm font-medium">Сумма</span>
      <div className="h-9 px-3 flex items-center rounded-md bg-muted text-sm">{sum(value)}</div>
    </div>
  );
}

/** Сумма строки работы: нормо-часы × количество × нормо-час. */
function WorkRowSum({ control, index }: { control: Control<Step4FormData>; index: number }) {
  const [rate, hours, qty] = useWatch({
    control,
    name: ['hourly_rate', `repair_works.${index}.hours`, `repair_works.${index}.qty`],
  });
  return <SumBox value={workAmount(hours, qty, rate)} />;
}

/** Сумма строки окраски: (окраска + полировка) × нормо-час. */
function PaintRowSum({ control, index }: { control: Control<Step4FormData>; index: number }) {
  const [rate, paint, polish] = useWatch({
    control,
    name: ['hourly_rate', `paint_works.${index}.paint_hours`, `paint_works.${index}.polish_hours`],
  });
  return <SumBox value={workAmount(paint, 1, rate) + workAmount(polish, 1, rate)} />;
}

/**
 * СТО, по которым определён нормо-час (MBS-15, п. 605.56: выборочное
 * обследование мастерских региона). Печатаются в списке литературы.
 */
function HourlySources({
  control,
  setValue,
}: {
  control: Control<Step4FormData>;
  setValue: UseFormSetValue<Step4FormData>;
}) {
  const sources = useFieldArray({ control, name: 'hourly_sources' });
  const rows = useWatch({ control, name: 'hourly_sources' }) ?? [];
  const rates = rows.map((r) => r?.rate ?? 0).filter((r) => r > 0);
  const average = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : 0;

  return (
    <div className="md:col-span-2 space-y-3 border border-border rounded-lg p-4 bg-muted/40">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <span className="text-sm font-medium">
          Откуда взят нормо-час: СТО региона (MBS-15, п. 605.56)
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => sources.append({ name: '', rate: undefined })}
        >
          + СТО
        </Button>
      </div>
      {sources.fields.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Не указано — в заключении будет «Samavtotexxizmat», как раньше.
        </p>
      )}
      {sources.fields.map((field, index) => (
        <div key={field.id} className="grid grid-cols-6 gap-2 items-end">
          <IsolatedTextField
            name={`hourly_sources.${index}.name`}
            maxLength={150}
            label="Название СТО"
            placeholder="Samavtotexxizmat"
            className="col-span-6 sm:col-span-3"
          />
          <IsolatedNumberField
            name={`hourly_sources.${index}.rate`}
            unit="сум"
            label="Нормо-час"
            optional
            className="col-span-4 sm:col-span-2"
          />
          <Button
            type="button"
            variant="destructive"
            size="sm"
            className="col-span-2 sm:col-span-1"
            aria-label="Удалить СТО"
            onClick={() => sources.remove(index)}
          >
            ✕
          </Button>
        </div>
      ))}
      {average > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Среднее по {rates.length} СТО: <strong>{sum(average)} сум</strong>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setValue('hourly_rate', average, { shouldValidate: true, shouldDirty: true })
            }
          >
            Подставить в нормо-час
          </Button>
        </div>
      )}
    </div>
  );
}

function Step4({ onValidationChange }: { onValidationChange: (isValid: boolean) => void }) {
  const step4Data = useFormStore((s) => s.step4);
  const setStep4 = useFormStore((s) => s.setStep4);
  const carModel = useFormStore((s) => s.step2?.car_model);
  const carClass = useFormStore((s) => s.step3?.car_class);

  const form = useForm<Step4FormData>({
    resolver: zodResolver(step4Schema),
    mode: 'onChange',
    defaultValues: { ...EMPTY_STEP4, ...step4Data },
  });
  useStepErrorFeedback(form);

  const {
    control,
    getValues,
    setValue,
    formState: { isValid },
  } = form;

  const repairWorks = useFieldArray({ control, name: 'repair_works' });
  const paintWorks = useFieldArray({ control, name: 'paint_works' });
  const spareParts = useFieldArray({ control, name: 'spare_parts' });
  const materials = useFieldArray({ control, name: 'materials' });

  const normColumn = useWatch({ control, name: 'norm_column' });
  const norms = useNorms({ model: carModel, carClass, column: normColumn });
  const suggested = norms.data?.suggested;
  /** Русское название нормы по номеру — подсказка под узбекским названием работы. */
  const normRuTitle = (n: number) => {
    const item = norms.data?.items.find((i) => i.n === n);
    return item ? `По-русски: ${normTitle(item)}` : undefined;
  };

  // Работа из сборника: снятие/ремонт/геометрия — в список работ, окраска и
  // полировка — в покрасочные работы. Название и часы потом можно поправить.
  const addNorm = (item: NormItem) => {
    // В документ — по-узбекски; русское название видно под полем работы.
    const name = item.title_uz ?? normTitle(item);
    if (item.kind === 'paint' || item.kind === 'polish') {
      paintWorks.append({
        part_name: name,
        paint_hours: item.kind === 'paint' ? item.hours : 0,
        polish_hours: item.kind === 'polish' ? item.hours : 0,
      });
    } else {
      repairWorks.append({
        part_name: name,
        kind: item.kind,
        hours: item.hours,
        qty: 1,
        norm_n: item.n,
      });
    }
    // Уведомление не длиннее 200 знаков, а названия норм бывают в 800.
    const short = name.length > 120 ? `${name.slice(0, 119)}…` : name;
    notify.success(`Добавлено: ${short} (${item.hours} н/ч)`);
  };

  // Добавляет стандартный набор материалов (без дублей по названию); эксперт
  // затем правит количество и цены или удаляет ненужное.
  const addDefaultMaterials = async () => {
    try {
      const defaults = await referenceService.getDefaultMaterials();
      const present = new Set(
        (getValues('materials') ?? []).map((m) => m.name.trim().toLowerCase()),
      );
      const missing = defaults.filter((m) => !present.has(m.name.trim().toLowerCase()));
      if (missing.length === 0) {
        notify.info('Все стандартные материалы уже добавлены');
        return;
      }
      materials.append(missing);
    } catch {
      notify.error('Не удалось загрузить стандартный набор материалов');
    }
  };

  // Sync validation state via formState.isValid subscription
  useValidationSync(isValid, onValidationChange);

  return (
    <Form {...form}>
      {/* Isolated, debounced Zustand sync — keeps the whole-form watch off this
          component's render path. */}
      <FormStoreSync control={control} setter={setStep4} />

      <div className="space-y-8">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Шаг 4: Tamirlash</h2>
          <p className="text-sm text-muted-foreground mt-2">
            Повреждения при осмотре, работы по нормам времени, покраска, запчасти и материалы
          </p>
        </div>

        <DamagesSection control={control} />

        <section>
          <h3 className="text-lg font-semibold text-foreground mb-4 pb-2 border-b">
            4.2 — Нормо-час и сборник норм
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <IsolatedNumberField
              name="hourly_rate"
              unit="сум"
              label="Нормо-час / Usta haqqi"
              required
              parse="float"
            />
            <FormField
              control={control}
              name="norm_column"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Нормы времени какой модели</FormLabel>
                  <Select
                    onValueChange={(v) =>
                      field.onChange(v === AUTO_COLUMN ? null : (v as NormColumn))
                    }
                    value={field.value ?? AUTO_COLUMN}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={AUTO_COLUMN}>
                        {suggested
                          ? `По модели: ${suggested.label}${suggested.byAnalog ? ' (аналог по классу)' : ''}`
                          : 'По модели (укажите модель и класс)'}
                      </SelectItem>
                      {NORM_COLUMNS.map((c) => (
                        <SelectItem key={c} value={c}>
                          {NORM_COLUMN_LABELS[c]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {norms.data?.source ?? 'Сборник норм «Узавтотеххизмат» 2013'}. Если модели нет в
                    сборнике, берутся нормы аналога (MBS-15); колонку можно выбрать вручную.
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
            <HourlySources control={control} setValue={setValue} />
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-lg font-semibold text-foreground pb-2 border-b">
            4.3 — Подбор работ по нормам
            {norms.data?.label && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                ({norms.data.label})
              </span>
            )}
          </h3>
          {!norms.isLoading && !norms.data?.column ? (
            <p className="text-sm text-muted-foreground">
              Укажите модель (шаг 2) и класс автомобиля (шаг 3) или выберите колонку сборника
              вручную.
            </p>
          ) : (
            <NormPicker
              items={norms.data?.items ?? []}
              isLoading={norms.isLoading}
              onAdd={addNorm}
            />
          )}
        </section>

        <section>
          <div className="flex flex-wrap justify-between items-center gap-2 mb-4 pb-2 border-b">
            <h3 className="text-lg font-semibold text-foreground">
              4.4 — Снятие-установка и ремонт
            </h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                repairWorks.append({
                  part_name: '',
                  kind: 'repair',
                  hours: 0,
                  qty: 1,
                  norm_n: null,
                })
              }
            >
              + Своя работа
            </Button>
          </div>

          {repairWorks.fields.length === 0 && (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              Нужна хотя бы одна работа: добавьте её из сборника норм (4.3) или кнопкой «+ Своя
              работа».
            </p>
          )}

          {repairWorks.fields.map((field, index) => (
            <div key={field.id} className="border border-border rounded-lg p-4 mb-3 bg-muted/40">
              <div className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
                <IsolatedTextField
                  name={`repair_works.${index}.part_name`}
                  maxLength={1000}
                  label={
                    field.norm_n ? `Работа (п. ${field.norm_n} сборника)` : 'Работа / Ish nomi'
                  }
                  description={field.norm_n ? normRuTitle(field.norm_n) : undefined}
                  className="col-span-2 md:col-span-6"
                />
                <FormField
                  control={control}
                  name={`repair_works.${index}.kind`}
                  render={({ field: f }) => (
                    <FormItem className="col-span-2">
                      <FormLabel>Таблица</FormLabel>
                      <Select onValueChange={f.onChange} value={f.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {WORK_KINDS.map((k) => (
                            <SelectItem key={k} value={k}>
                              {WORK_KIND_LABELS[k]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <IsolatedNumberField
                  name={`repair_works.${index}.hours`}
                  unit="н/ч"
                  label="Н/ч"
                  parse="float"
                />
                <IsolatedNumberField
                  name={`repair_works.${index}.qty`}
                  label="Кол-во"
                  parse="float"
                  emptyValue={1}
                />
                <div>
                  <WorkRowSum control={control} index={index} />
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => repairWorks.remove(index)}
                >
                  Удалить
                </Button>
              </div>
            </div>
          ))}
        </section>

        <section>
          <div className="flex flex-wrap justify-between items-center gap-2 mb-4 pb-2 border-b">
            <h3 className="text-lg font-semibold text-foreground">4.5 — Окраска и полировка</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => paintWorks.append({ part_name: '', paint_hours: 0, polish_hours: 0 })}
            >
              + Свой элемент
            </Button>
          </div>
          {paintWorks.fields.length > 0 && (
            <p className="text-xs text-muted-foreground mb-3">
              В заключении окраска и полировка идут двумя строками: сумма нормо-часов всех
              элементов. Надбавка за возраст на окраску не начисляется.
            </p>
          )}
          {paintWorks.fields.map((field, index) => (
            <div key={field.id} className="border border-border rounded-lg p-4 mb-3 bg-muted/40">
              <div className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
                <IsolatedTextField
                  name={`paint_works.${index}.part_name`}
                  maxLength={1000}
                  label="Элемент / Detal"
                  className="col-span-2 md:col-span-6"
                />
                <IsolatedNumberField
                  name={`paint_works.${index}.paint_hours`}
                  unit="н/ч"
                  label="Окраска"
                  parse="float"
                  className="md:col-span-2"
                />
                <IsolatedNumberField
                  name={`paint_works.${index}.polish_hours`}
                  unit="н/ч"
                  label="Полировка"
                  parse="float"
                  className="md:col-span-2"
                />
                <div>
                  <PaintRowSum control={control} index={index} />
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => paintWorks.remove(index)}
                >
                  Удалить
                </Button>
              </div>
            </div>
          ))}
        </section>

        <section>
          <div className="flex flex-wrap justify-between items-center gap-2 mb-4 pb-2 border-b">
            <h3 className="text-lg font-semibold text-foreground">
              4.6 — Запчасти / Ehtiyot qismlar
            </h3>
            <Button
              type="button"
              onClick={() => spareParts.append({ name: '', qty: 1, price: 0 })}
              size="sm"
            >
              + Добавить
            </Button>
          </div>
          {spareParts.fields.map((field, index) => (
            <div key={field.id} className="border border-border rounded-lg p-4 mb-3 bg-muted/40">
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_6rem_minmax(10rem,1fr)_auto] gap-3 items-end">
                <SparePartNameField
                  control={control}
                  index={index}
                  carModel={carModel}
                  getValues={getValues}
                  setValue={setValue}
                />
                <IsolatedNumberField
                  name={`spare_parts.${index}.qty`}
                  label="Кол-во / Miqdor"
                  emptyValue={1}
                />
                <IsolatedNumberField
                  name={`spare_parts.${index}.price`}
                  unit="сум"
                  label="Цена / Narxi"
                  parse="float"
                />
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => spareParts.remove(index)}
                >
                  Удалить
                </Button>
              </div>
            </div>
          ))}
        </section>

        <section>
          <div className="flex flex-wrap justify-between items-center gap-2 mb-4 pb-2 border-b">
            <h3 className="text-lg font-semibold text-foreground">4.7 — Материалы / Materiallar</h3>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={addDefaultMaterials}>
                Стандартный набор
              </Button>
              <Button
                type="button"
                onClick={() => materials.append({ name: '', qty: 1, unit: '', price: 0 })}
                size="sm"
              >
                + Добавить
              </Button>
            </div>
          </div>
          {materials.fields.map((field, index) => (
            <div key={field.id} className="border border-border rounded-lg p-4 mb-3 bg-muted/40">
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
                <IsolatedTextField
                  name={`materials.${index}.name`}
                  maxLength={255}
                  label="Название / Nom"
                  className="md:col-span-2"
                />
                <IsolatedNumberField
                  name={`materials.${index}.qty`}
                  label="Кол-во / Miqdor"
                  parse="float"
                  emptyValue={1}
                />
                <IsolatedTextField
                  name={`materials.${index}.unit`}
                  maxLength={20}
                  label="Ед. / O'lchov"
                  placeholder="кг, литр, дона"
                />
                <IsolatedNumberField
                  name={`materials.${index}.price`}
                  unit="сум"
                  label="Цена / Narxi"
                  parse="float"
                />
              </div>
              <div className="flex justify-end mt-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => materials.remove(index)}
                >
                  Удалить
                </Button>
              </div>
            </div>
          ))}
        </section>

        <TqySection control={control} setValue={setValue} />

        <Step4Totals control={control} />
      </div>
    </Form>
  );
}

export default Step4;
