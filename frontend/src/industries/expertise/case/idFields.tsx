import { useState } from 'react';
import {
  PLATE_FORMATS,
  PLATE_KINDS,
  detectPlateKind,
  formatPlate,
  maskEngineNumber,
  maskPlate,
  maskTechPassport,
  maskVin,
  ownerNameError,
  plateError,
  vinModelYears,
  type PlateKind,
} from '@expertise-valuation';
import { Field } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';

/**
 * Поля с маской для идентификаторов автомобиля и владельца — как в AvtoExpert Pro: ввод сам отбрасывает лишнее (длиннее номера не
 * набрать), русские буквы-двойники заменяются латиницей, формат проверяется по виду номера. Те же правила сервер применяет при
 * сохранении, так что экран и сервер не расходятся.
 */

/** Вид госномера и сам номер. Вид определяется по уже введённому номеру, его можно сменить — номер перестроится по шаблону */
export function PlateField({ value, onChange, disabled, label = 'Госномер' }: { value: string; onChange: (v: string) => void; disabled?: boolean; label?: string }) {
  const [kind, setKind] = useState<PlateKind>(() => detectPlateKind(value));
  const error = value.trim() ? plateError(value, kind) : null;
  return (
    <Field label={label} error={error ?? undefined} hint={error ? undefined : `Например ${PLATE_FORMATS[kind].example}; «/» поставится сам`}>
      <div className="flex flex-col gap-1.5">
        <NativeSelect
          value={kind}
          disabled={disabled}
          aria-label="Вид госномера"
          onChange={(e) => {
            const k = e.target.value as PlateKind;
            setKind(k);
            onChange(maskPlate(value, k));
          }}
        >
          {PLATE_KINDS.map((k) => (
            <option key={k} value={k}>
              {PLATE_FORMATS[k].label}
            </option>
          ))}
        </NativeSelect>
        <Input
          type="text"
          value={value}
          maxLength={15}
          disabled={disabled}
          placeholder={PLATE_FORMATS[kind].example}
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => onChange(maskPlate(e.target.value, kind))}
          onBlur={() => {
            const f = formatPlate(value, kind);
            if (f !== value) onChange(f);
          }}
        />
      </div>
    </Field>
  );
}

/** VIN: 17 знаков, счётчик; год выпуска не сходится с 10-м знаком VIN — предупреждение (не ошибка: не у всех производителей он кодирует год) */
export function VinField({ value, onChange, disabled, carYear }: { value: string; onChange: (v: string) => void; disabled?: boolean; carYear?: number | null }) {
  const years = value.length === 17 && carYear ? vinModelYears(value).filter((y) => y >= 1990 && y <= new Date().getFullYear() + 1) : [];
  const mismatch = years.length > 0 && !years.some((y) => Math.abs(y - (carYear ?? 0)) <= 1);
  return (
    <Field label="VIN" hint={mismatch ? undefined : `${value.length}/17 · латиница и цифры, без I, O, Q`}>
      <div className="flex flex-col gap-1">
        <Input type="text" value={value} maxLength={17} disabled={disabled} autoCapitalize="characters" autoComplete="off" placeholder="XWB5M31BDCA084597" onChange={(e) => onChange(maskVin(e.target.value))} />
        {mismatch && (
          <span className="text-[13px] text-[color:var(--warn,#d99a00)]">
            По VIN (10-й знак «{value.charAt(9)}») модельный год {years.join(' или ')}, а указан {carYear}. Проверьте год выпуска и VIN по техпаспорту.
          </span>
        )}
      </div>
    </Field>
  );
}

/** Техпаспорт: серия (до 3 латинских букв) и номер (до 7 цифр), пробел ставится сам */
export function TechPassportField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Field label="Техпаспорт" hint="Например AAF 1234567; пробел поставится сам">
      <Input type="text" value={value} maxLength={11} disabled={disabled} autoCapitalize="characters" autoComplete="off" placeholder="AAF 1234567" onChange={(e) => onChange(maskTechPassport(e.target.value))} />
    </Field>
  );
}

/** Номер двигателя: как в техпаспорте — цифры, у иномарок и буквы */
export function EngineNumberField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Field label="Номер двигателя" hint="Цифры; у иномарок бывают и буквы (F16D3 123456)">
      <Input type="text" value={value} maxLength={25} disabled={disabled} autoCapitalize="characters" autoComplete="off" onChange={(e) => onChange(maskEngineNumber(e.target.value))} />
    </Field>
  );
}

/** Владелец: не меньше двух слов, только буквы; ошибка показывается, когда человек ушёл из поля, а не посреди набора */
export function OwnerNameField({ value, onChange, disabled, hint = 'Если не совпадает с заказчиком' }: { value: string; onChange: (v: string) => void; disabled?: boolean; hint?: string }) {
  const [touched, setTouched] = useState(false);
  const error = touched ? ownerNameError(value) : null;
  return (
    <Field label="Владелец автомобиля" hint={error ? undefined : hint} error={error ?? undefined}>
      <Input type="text" value={value} maxLength={120} disabled={disabled} onChange={(e) => onChange(e.target.value)} onBlur={() => setTouched(true)} />
    </Field>
  );
}
