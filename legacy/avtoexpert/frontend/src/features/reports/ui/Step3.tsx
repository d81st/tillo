import { zodResolver } from '@hookform/resolvers/zod';
import { memo, type ReactNode } from 'react';
import { type Control, useForm, useWatch } from 'react-hook-form';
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
import {
  BARGAIN_OPTIONS,
  CAR_CLASS_OPTIONS,
  CONDITION_OPTIONS,
  PRODUCTION_STATUSES,
  REGION_OPTIONS,
  USAGE_OPTIONS,
} from '@/constants/reference';
import { type Step3FormData, step3Schema } from '@/features/reports/schema/step3.schema';
import { formatSum } from '@/shared/lib/formatters';
import { useStepErrorFeedback } from '../hooks/useStepErrorFeedback';
import { useValidationSync } from '../hooks/useValidationSync';
import { valuationFromForm } from '../lib/formValuation';
import { defaultStep3 } from '../lib/reportMapper';
import { MANUAL_WEAR_THRESHOLD_PCT, MIN_MANUAL_WEAR_PCT } from '../lib/valuation';
import { useFormStore } from '../model/useFormStore';
import type { Step3Data } from '../types';
import { CheckboxField, RadioField } from './fields/form-fields';
import { FormStoreSync, IsolatedNumberField, IsolatedTextField } from './fields/isolated-fields';

type Ctl = { control: Control<Step3FormData> };

const STOPPED = 'Снят с производства';
const pct = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `${Math.round(n * 100) / 100}%`;

// --- Small controls ---------------------------------------------------------

function SelectField<T extends string | number>({
  control,
  name,
  label,
  options,
  placeholder = 'Выберите...',
}: Ctl & {
  name: keyof Step3FormData;
  label: ReactNode;
  options: readonly { value: T; label: string }[];
  placeholder?: string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <Select
            onValueChange={(val) => {
              const opt = options.find((o) => String(o.value) === val);
              field.onChange(opt ? opt.value : undefined);
            }}
            value={field.value === undefined || field.value === null ? '' : String(field.value)}
          >
            <FormControl>
              <SelectTrigger>
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={String(o.value)} value={String(o.value)}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

// --- Conditional sections (each subscribes only to what it needs) -----------

const StopYearField = memo(function StopYearField({ control }: Ctl) {
  const status = useWatch({ control, name: 'production_status' });
  if (status !== STOPPED) return null;
  return (
    <IsolatedNumberField
      group={false}
      name="production_stop_year"
      label="Год снятия с производства / Ishlab chiqarish to'xtatilgan yil"
      required
      optional
      description="Нужен для функционального износа (MBS-15, п. 65)"
    />
  );
});

const AnalogsHint = memo(function AnalogsHint({ control }: Ctl) {
  const [status, isLocal] = useWatch({ control, name: ['production_status', 'is_local'] });
  const text =
    status === STOPPED
      ? 'Модель снята с производства: аналоги необязательны. Если они есть, укажите не меньше двух.'
      : isLocal
        ? 'Нужно не меньше трёх аналогов (MBS-15, п. 605.23).'
        : 'Для импортной машины достаточно двух аналогов (MBS-15, п. 605.23).';
  return <p className="text-sm text-muted-foreground">{text}</p>;
});

const FunctionalWearFields = memo(function FunctionalWearFields({ control }: Ctl) {
  const status = useWatch({ control, name: 'production_status' });
  if (status !== STOPPED) return null;
  return (
    <section className="space-y-3 border border-border rounded-lg p-4">
      <h4 className="font-medium text-foreground">Функциональный и экономический износ</h4>
      <p className="text-sm text-muted-foreground">
        2% за каждый год после снятия с производства, но не больше 20%. Плюс отмеченные факторы.
      </p>
      <CheckboxField
        control={control}
        name="parts_discontinued"
        label="Выпуск запчастей прекращён (+20%)"
      />
      <CheckboxField
        control={control}
        name="prior_accidents"
        label="Машина раньше попадала в ДТП (+5%)"
      />
      <CheckboxField
        control={control}
        name="many_owners"
        label="Больше трёх владельцев по документам (+5%)"
      />
      <IsolatedNumberField
        name="economic_wear_pct"
        unit="%"
        label="Экономический износ"
        parse="float"
        emptyValue={0}
        description="Обычно 0. Не больше 20% (п. 66)"
        className="max-w-xs"
      />
    </section>
  );
});

// --- Live calculation -------------------------------------------------------

function Row({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className="flex justify-between items-center gap-4 bg-card p-3 rounded border">
      <span className="text-foreground">{label}</span>
      <span
        className={strong ? 'font-bold text-xl text-foreground' : 'font-semibold text-foreground'}
      >
        {value}
      </span>
    </div>
  );
}

const Step3Summary = memo(function Step3Summary({ control }: Ctl) {
  const values = useWatch({ control }) as Step3Data;
  const step1 = useFormStore((s) => s.step1);
  const step2 = useFormStore((s) => s.step2);
  const v = valuationFromForm(step1, step2, values);
  if (!v) return null;
  const stopped = values.production_status === STOPPED;

  return (
    <section className="bg-muted/40 border border-border rounded-lg p-6 space-y-3">
      <h3 className="font-semibold text-foreground">Авто-расчёт по MBS-15 / Avtomatik hisob</h3>

      <Row label="Средняя цена аналогов" value={formatSum(v.market.averagePrice)} />
      <Row label="Рыночная стоимость (с учётом торга)" value={formatSum(v.market.marketPrice)} />

      {v.physical && (
        <Row
          label={`Физический износ: (${v.physical.annualPct}% × ${v.ageYears} г. ${
            v.physical.mileagePct >= 0 ? '+' : '−'
          } ${Math.abs(v.physical.mileagePct)}% за пробег) × ${v.physical.regionCoef}`}
          value={`${pct(v.physical.pct)}${v.physical.capped ? ' (предел 90%)' : ''}`}
        />
      )}
      {v.physicalPct !== null && v.physical && v.physicalPct !== v.physical.pct && (
        <Row label="Физический износ после корректировки" value={pct(v.physicalPct)} />
      )}
      {stopped && <Row label="Функциональный износ" value={pct(v.functional.pct)} />}
      <Row
        label={
          v.wearMethod === 'price'
            ? 'Износ автомобиля: (цена нового − рыночная) / цена нового'
            : 'Износ автомобиля (накопленный)'
        }
        value={pct(v.vehicleWearPct)}
        strong
      />
      <Row
        label="Износ запчастей (не больше 50%, до 10% не применяется)"
        value={pct(v.partsWearPct)}
      />
      <Row
        label="Надбавка к ремонтным работам (старше 5 лет: 10%, старше 8 лет: 20%)"
        value={`${v.laborMarkupPct}%`}
      />
      {step2?.odometer_status === 'Неисправен' && (
        <Row
          label={`Пробег по методике: ${v.avgAnnualMileageK} тыс. км × ${v.ageYears} г.`}
          value={`${v.mileageByMethodKm.toLocaleString('ru-RU')} км`}
        />
      )}
      {!values.car_class && (
        <p className="text-sm text-amber-800">Выберите класс автомобиля, чтобы посчитать износ.</p>
      )}
      {!stopped && v.vehicleWearPct === null && (
        <p className="text-sm text-amber-800">
          Для износа нужны аналоги, коэффициент торга и цена нового автомобиля.
        </p>
      )}
      <ManualWearFields control={control} allowed={v.manualAllowed} />
    </section>
  );
});

function ManualWearFields({ control, allowed }: Ctl & { allowed: boolean }) {
  if (!allowed) return null;
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <p className="text-sm text-foreground">
        Расчётный физический износ больше {MANUAL_WEAR_THRESHOLD_PCT}%. Эксперт вправе его
        скорректировать по техническому состоянию (п. 68, прил. 10), но не ниже{' '}
        {MIN_MANUAL_WEAR_PCT}%. Оставьте поле пустым, чтобы использовать расчёт.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <SelectField
          control={control}
          name="wear_condition"
          label="Техническое состояние"
          options={CONDITION_OPTIONS}
        />
        <IsolatedNumberField
          name="manual_wear_pct"
          unit="%"
          label="Физический износ эксперта"
          parse="float"
          optional
        />
      </div>
    </div>
  );
}

// --- Step -------------------------------------------------------------------

function renderAnalog(index: 1 | 2 | 3) {
  return (
    <div key={index} className="border border-border rounded-lg p-4 bg-muted/40">
      <h4 className="font-medium text-foreground mb-3">
        Аналог {index} / Analog {index}
      </h4>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <IsolatedNumberField name={`analog${index}_mileage`} unit="км" label="Пробег" />
        <IsolatedNumberField name={`analog${index}_price`} unit="сум" label="Цена" />
        <IsolatedTextField
          name={`analog${index}_source`}
          maxLength={500}
          label="Источник / Manba"
          placeholder="olx.uz/… или «Авторынок Самарканд»"
          description="Сайт, ссылка или место; печатается в заключении (MBS-15, п. 605.12)"
          className="md:col-span-2"
        />
      </div>
    </div>
  );
}

function Step3({
  onValidationChange,
  embedded,
}: {
  onValidationChange: (isValid: boolean) => void;
  /** Внутри блока страницы просмотра: без заголовка шага. */
  embedded?: boolean;
}) {
  const step3Data = useFormStore((s) => s.step3);
  const carModel = useFormStore((s) => s.step2?.car_model);
  const setStep3 = useFormStore((s) => s.setStep3);

  const form = useForm<Step3FormData>({
    resolver: zodResolver(step3Schema),
    mode: 'onChange',
    defaultValues: (step3Data ?? defaultStep3(carModel)) as Step3FormData,
  });
  useStepErrorFeedback(form);

  const {
    control,
    formState: { isValid },
  } = form;

  useValidationSync(isValid, onValidationChange);

  return (
    <Form {...form}>
      {/* Isolated, debounced Zustand sync — keeps the whole-form watch off this
          component's render path. */}
      <FormStoreSync control={control} setter={setStep3 as (d: Step3FormData) => void} />

      <div className="space-y-8">
        {!embedded && (
          <div>
            <h2 className="text-2xl font-bold text-foreground">Шаг 3: Bozor bahosi</h2>
            <p className="text-sm text-muted-foreground mt-2">
              Рыночная стоимость и износ по стандарту оценки MBS-15 (2025)
            </p>
          </div>
        )}

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <RadioField
            control={control}
            name="production_status"
            label="Статус производства / Ishlab chiqarish holati"
            options={PRODUCTION_STATUSES}
          />
          <StopYearField control={control} />
        </section>

        <section className="space-y-4">
          <h3 className="text-lg font-semibold text-foreground">Аналоги / Analoglar</h3>
          <AnalogsHint control={control} />
          {renderAnalog(1)}
          {renderAnalog(2)}
          {renderAnalog(3)}
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <IsolatedNumberField
            name="factory_price"
            unit="сум"
            label="Цена нового автомобиля / Yangisining narxi"
            optional
            description="Обязательно, если модель выпускается"
          />
          <SelectField
            control={control}
            name="bargain_pct"
            label="Коэффициент торга / Savdolashish koeffitsienti"
            options={BARGAIN_OPTIONS.map((p) => ({ value: p, label: `${p}%` }))}
          />
        </section>

        <section className="space-y-4">
          <h3 className="text-lg font-semibold text-foreground">Параметры износа</h3>
          <p className="text-sm text-muted-foreground">
            Подставлены по модели автомобиля. Проверьте и при необходимости измените.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <SelectField
              control={control}
              name="car_class"
              label={
                <>
                  Класс автомобиля (прил. 8) <span className="text-red-500">*</span>
                </>
              }
              options={CAR_CLASS_OPTIONS}
            />
            <IsolatedNumberField
              name="car_length_m"
              unit="м"
              label="Длина кузова"
              parse="float"
              optional
              description="Для среднегодового пробега (прил. 9)"
            />
            <RadioField
              control={control}
              name="is_local"
              label="Производство"
              options={[
                { value: true, label: 'Местная сборка' },
                { value: false, label: 'Импорт' },
              ]}
            />
            <SelectField
              control={control}
              name="usage_type"
              label="Кто эксплуатирует"
              options={USAGE_OPTIONS}
            />
            <SelectField
              control={control}
              name="region_type"
              label="Населённый пункт (коэффициент A, прил. 7)"
              options={REGION_OPTIONS}
            />
          </div>
          <FunctionalWearFields control={control} />
        </section>

        <Step3Summary control={control} />
      </div>
    </Form>
  );
}

export default Step3;
