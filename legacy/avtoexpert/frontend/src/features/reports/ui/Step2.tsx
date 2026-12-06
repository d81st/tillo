import { zodResolver } from '@hookform/resolvers/zod';
import { memo } from 'react';
import {
  type Control,
  type UseFormGetValues,
  type UseFormSetValue,
  useForm,
  useWatch,
} from 'react-hook-form';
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
  BODY_TYPES,
  CAR_COLORS,
  CAR_MODELS,
  EQUIPMENT_LEVELS,
  generateYearOptions,
  MANUFACTURERS,
  ODOMETER_STATUSES,
  PAINT_TYPES,
  TRANSMISSION_TYPES,
} from '@/constants/reference';
import { type Step2FormData, step2Schema } from '@/features/reports/schema/step2.schema';
import { useStepErrorFeedback } from '../hooks/useStepErrorFeedback';
import { useValidationSync } from '../hooks/useValidationSync';
import {
  formatPlate,
  latinUpper,
  maskPlate,
  maskTechPassport,
  PLATE_FORMATS,
  PLATE_KINDS,
  type PlateKind,
  vinModelYears,
} from '../lib/vehicleIds';
import { useFormStore } from '../model/useFormStore';
import { ComboboxField, RadioField } from './fields/form-fields';
import { FormStoreSync, IsolatedNumberField, IsolatedTextField } from './fields/isolated-fields';

/** Пояснение при неисправном одометре; подписано только на статус одометра. */
const FaultyOdometerHint = memo(function FaultyOdometerHint({
  control,
}: {
  control: Control<Step2FormData>;
}) {
  const status = useWatch({ control, name: 'odometer_status' });
  if (status !== 'Неисправен') return null;
  return (
    <p className="md:col-span-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
      Одометр неисправен: в заключении будет «-», а пробег по методике рассчитается сам на шаге 3 по
      среднегодовому пробегу (MBS-15, приложение 9).
    </p>
  );
});

/**
 * Предупреждение, если год выпуска не совпадает с 10-м знаком VIN (модельный
 * год). Не ошибка: у части производителей этот знак год не кодирует.
 */
const VinYearHint = memo(function VinYearHint({ control }: { control: Control<Step2FormData> }) {
  const [vin, year] = useWatch({ control, name: ['vin_code', 'car_year'] });
  if (vin?.length !== 17 || !year) return null;
  const years = vinModelYears(vin).filter((y) => y >= 1990 && y <= new Date().getFullYear() + 1);
  if (years.length === 0 || years.some((y) => Math.abs(y - year) <= 1)) return null;
  return (
    <p className="md:col-span-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
      По VIN (10-й знак «{vin.charAt(9)}») модельный год {years.join(' или ')}, а выбран {year}.
      Проверьте год выпуска и VIN по техпаспорту.
    </p>
  );
});

/** Вид госномера и сам номер: формат проверяется по выбранному виду. */
function PlateFields({
  control,
  setValue,
  getValues,
}: {
  control: Control<Step2FormData>;
  setValue: UseFormSetValue<Step2FormData>;
  getValues: UseFormGetValues<Step2FormData>;
}) {
  const kind = useWatch({ control, name: 'plate_kind' }) ?? 'private';
  return (
    <>
      <FormField
        control={control}
        name="plate_kind"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Вид госномера / Raqam turi</FormLabel>
            <Select
              onValueChange={(v) => {
                field.onChange(v);
                // Номер приводится к шаблону нового вида (H, M ставятся сами).
                setValue(
                  'license_plate',
                  maskPlate(getValues('license_plate') ?? '', v as PlateKind),
                  {
                    shouldValidate: true,
                  },
                );
              }}
              value={field.value ?? 'private'}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {PLATE_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {PLATE_FORMATS[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      <IsolatedTextField
        name="license_plate"
        maxLength={15}
        label="Госномер / Davlat raqami"
        required
        placeholder={PLATE_FORMATS[kind].example}
        transformValue={(raw) => maskPlate(raw, kind)}
        description={`Например ${PLATE_FORMATS[kind].example}; «/» поставится сам`}
        registerOptions={{
          onBlur: (e: { target: { value: string } }) => {
            const formatted = formatPlate(e.target.value, getValues('plate_kind') ?? 'private');
            if (formatted !== e.target.value) {
              setValue('license_plate', formatted, { shouldValidate: true, shouldDirty: true });
            }
          },
        }}
      />
    </>
  );
}

interface StepFormProps {
  onValidationChange: (isValid: boolean) => void;
  /** Внутри блока страницы просмотра: без заголовка шага. */
  embedded?: boolean;
}

function Step2({ onValidationChange, embedded }: StepFormProps) {
  const step2Data = useFormStore((s) => s.step2);
  const setStep2 = useFormStore((s) => s.setStep2);

  const form = useForm<Step2FormData>({
    resolver: zodResolver(step2Schema),
    mode: 'onChange',
    defaultValues: step2Data ?? {
      car_model: '',
      car_year: new Date().getFullYear(),
      car_color: '',
      body_type: '',
      license_plate: '',
      plate_kind: 'private',
      owner_name: '',
      tech_passport: '',
      tech_passport_place: '',
      mileage: 0,
      odometer_status: 'Исправен',
      vin_code: '',
      engine_number: '',
      transmission_type: '',
      camera_model: '',
      passport_match: true,
    },
  });
  useStepErrorFeedback(form);

  const {
    control,
    setValue,
    getValues,
    formState: { isValid },
  } = form;

  // Sync validation state via formState.isValid subscription
  useValidationSync(isValid, onValidationChange);

  const yearOptions = generateYearOptions();

  return (
    <Form {...form}>
      {/* Isolated, debounced Zustand sync — keeps the whole-form watch off this
          component's render path. */}
      <FormStoreSync control={control} setter={setStep2} />

      <div className="space-y-8">
        {!embedded && (
          <div>
            <h2 className="text-2xl font-bold text-foreground">Шаг 2: Identifikatsiya</h2>
            <p className="text-sm text-muted-foreground mt-2">
              Идентификация автомобиля и владельца
            </p>
          </div>
        )}

        {/* Блок 2.1 */}
        <section>
          <h3 className="text-lg font-semibold text-foreground mb-4 pb-2 border-b">
            2.1 — Данные автомобиля
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <ComboboxField
              control={control}
              name="car_model"
              label="Модель / Avtomobil modeli"
              required
              placeholder="Выберите модель или впишите свою"
              options={CAR_MODELS.map((m) => ({ value: m }))}
            />

            <FormField
              control={control}
              name="car_year"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Год выпуска / Ishlab chiqarilgan <span className="text-red-500">*</span>
                  </FormLabel>
                  <Select
                    onValueChange={(val) => field.onChange(Number(val))}
                    value={String(field.value)}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Выберите год" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {yearOptions.map((year) => (
                        <SelectItem key={year} value={String(year)}>
                          {year}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <ComboboxField
              control={control}
              name="car_color"
              label="Цвет / Rangi"
              required
              placeholder="Выберите цвет или впишите свой"
              description="Как в заключении: узбекский, кириллица"
              options={CAR_COLORS.map((c) => ({ value: c.value, hint: c.label }))}
            />

            <FormField
              control={control}
              name="body_type"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Тип кузова / Kuzov turi <span className="text-red-500">*</span>
                  </FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Выберите..." />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {BODY_TYPES.map((t) => (
                        <SelectItem key={t.value} value={t.value}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <PlateFields control={control} setValue={setValue} getValues={getValues} />
          </div>
        </section>

        {/* Блок 2.2 */}
        <section>
          <h3 className="text-lg font-semibold text-foreground mb-4 pb-2 border-b">
            2.2 — Данные владельца
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <IsolatedTextField
              name="owner_name"
              maxLength={255}
              label="Ф.И.О. / F.I.O"
              required
              placeholder="Қурбонов Асад / Qurbonov Asad"
              description="Кириллица или латиница; для организации — её название"
            />

            <IsolatedTextField
              name="tech_passport"
              maxLength={11}
              label="Техпаспорт / Texpassport"
              required
              placeholder="AAF 1234567"
              transformValue={maskTechPassport}
            />

            <IsolatedTextField
              name="tech_passport_place"
              maxLength={255}
              label="Кем выдан техпаспорт / Berilgan joy"
              required
              placeholder="Самарқанд шаҳар ЙҲХБ"
              className="md:col-span-2"
            />
          </div>
        </section>

        {/* Блок 2.3 */}
        <section>
          <h3 className="text-lg font-semibold text-foreground mb-4 pb-2 border-b">
            2.3 — Технические данные
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <IsolatedNumberField
              name="mileage"
              unit="км"
              label="Одометр / Odometr"
              optional
              description="Обязательно при исправном одометре"
            />

            <RadioField
              control={control}
              name="odometer_status"
              label="Статус одометра / Odometr holati"
              required
              options={ODOMETER_STATUSES}
            />

            <FaultyOdometerHint control={control} />

            <IsolatedTextField
              name="vin_code"
              label="VIN-код / VIN kod"
              required
              placeholder="XWB5M31BDCA084597"
              maxLength={17}
              transformValue={(raw) =>
                latinUpper(raw)
                  .replace(/[^A-Z0-9]/g, '')
                  .slice(0, 17)
              }
              counter={17}
              description="17 знаков, буквы I, O и Q не используются"
              className="md:col-span-2"
            />

            <VinYearHint control={control} />

            <IsolatedTextField
              name="engine_number"
              label="Номер двигателя / Dvigatel raqami"
              placeholder="Необязательно: 220490170 или F16D3 123456"
              maxLength={25}
              transformValue={(raw) => latinUpper(raw).replace(/[^A-Z0-9 *./-]/g, '')}
              description="Как в техпаспорте: цифры, у иномарок бывают и буквы"
            />
          </div>
        </section>

        {/* Блок 2.4 */}
        <section>
          <h3 className="text-lg font-semibold text-foreground mb-4 pb-2 border-b">
            2.4 — Внешний осмотр
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <FormField
              control={control}
              name="transmission_type"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Тип трансмиссии / Transmissiya turi <span className="text-red-500">*</span>
                  </FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Выберите..." />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {TRANSMISSION_TYPES.map((t) => (
                        <SelectItem key={t.value} value={t.value}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <RadioField
              control={control}
              name="passport_match"
              label="Сравнение с техпаспортом / Taqqoslash"
              required
              options={[
                { value: true, label: 'Совпадает / Mos keladi' },
                { value: false, label: 'Не совпадает / Mos kelmaydi' },
              ]}
            />

            <IsolatedTextField
              name="camera_model"
              maxLength={255}
              label="Модель камеры / Kamera modeli"
              placeholder="Необязательно"
            />
          </div>
        </section>

        {/* Блок 2.5 */}
        <section>
          <h3 className="text-lg font-semibold text-foreground mb-1 pb-2 border-b">
            2.5 — Дополнительно / Qo'shimcha
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            Необязательно. По стандарту MBS-15 (п. 605.15) эти данные указываются в заключении; что
            заполнено, попадёт в таблицу данных о машине.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <ComboboxField
              control={control}
              name="manufacturer"
              label="Производитель / Ishlab chiqaruvchi"
              placeholder="UzAuto Motors"
              options={MANUFACTURERS.map((m) => ({ value: m }))}
            />
            <IsolatedTextField
              name="modification"
              maxLength={100}
              label="Модификация / Modifikatsiya"
              placeholder="1.5 AT"
            />
            <ComboboxField
              control={control}
              name="equipment"
              label="Комплектация / Komplektatsiya"
              placeholder="LTZ"
              options={EQUIPMENT_LEVELS.map((m) => ({ value: m }))}
            />
            <ComboboxField
              control={control}
              name="paint_type"
              label="Тип покраски / Bo'yoq turi"
              placeholder="Выберите или впишите"
              options={PAINT_TYPES.map((p) => ({ value: p.value, hint: p.label }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <IsolatedNumberField name="seats" label="Мест / O'rindiq" optional />
              <IsolatedNumberField name="doors" label="Дверей / Eshik" optional />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <IsolatedNumberField
                name="engine_volume"
                unit="см³"
                label="Объём двигателя"
                optional
              />
              <IsolatedNumberField name="engine_power" unit="л.с." label="Мощность" optional />
              <IsolatedNumberField name="engine_cylinders" label="Цилиндров" optional />
            </div>
          </div>
        </section>
      </div>
    </Form>
  );
}

export default Step2;
