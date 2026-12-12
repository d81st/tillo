/** @jsxImportSource solid-js */
import { createEffect, createSignal, on, Show, type JSX } from 'solid-js';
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
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Field, IconButton } from '../../../solid/shared/ui';

/**
 * Поля формы заключения: числа, строки списков, госномер, VIN, техпаспорт, номер двигателя, владелец. Поле с маской показывает ровно то,
 * что принято (как управляемое поле React): лишний знак не появляется даже на миг.
 */

/** Ввод с маской: значение после маски — в поле и наружу */
const masked = (mask: (raw: string) => string, onChange: (v: string) => void) => (e: InputEvent & { currentTarget: HTMLInputElement }) => {
  const v = mask(e.currentTarget.value);
  if (e.currentTarget.value !== v) e.currentTarget.value = v;
  onChange(v);
};

/**
 * Числовое поле формы: пока человек печатает («12,» или «0,»), показывается то, что набрано; наружу уходит число или null.
 * Целые — только цифры; дробные — с запятой или точкой. group — тысячи через пробел («84 000»).
 */
export function NumField(props: { value: number | null; onChange: (v: number | null) => void; decimal?: boolean; disabled?: boolean; placeholder?: string; label?: string; max?: number; group?: boolean }) {
  const show = (n: number) => (props.group && !props.decimal ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : String(n).replace('.', ','));
  const [text, setText] = createSignal(props.value === null ? '' : show(props.value));
  // Значение пришло снаружи (сохранение, правка другого человека) — показать его, если набранное значит другое число
  createEffect(
    on(
      () => props.value,
      (value) => {
        const t = text();
        const cur = t.trim() === '' ? null : Number(t.replace(/\s/g, '').replace(',', '.'));
        if (cur !== value) setText(value === null ? '' : show(value));
      },
      { defer: true },
    ),
  );
  return (
    <Input
      type="text"
      inputMode={props.decimal ? 'decimal' : 'numeric'}
      value={text()}
      disabled={props.disabled}
      placeholder={props.placeholder}
      aria-label={props.label}
      onInput={(e) => {
        const raw = e.currentTarget.value.replace(props.decimal ? /[^\d.,]/g : /\D/g, '');
        const shown = props.group && !props.decimal ? raw.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : raw;
        if (e.currentTarget.value !== shown) e.currentTarget.value = shown;
        setText(shown);
        if (raw === '' || raw === ',' || raw === '.') return props.onChange(null);
        const n = Number(raw.replace(',', '.'));
        if (Number.isFinite(n)) props.onChange(Math.min(n, props.max ?? 1_000_000_000));
      }}
    />
  );
}

export const yesNo = (v: boolean | null) => (v === null ? '' : v ? 'yes' : 'no');

/** Строка списка в форме (работа, запчасть, материал): поля и кнопка «убрать» */
export function RowCard(props: { children: JSX.Element; onRemove: () => void; disabled?: boolean; label: string }) {
  return (
    <div class="flex items-start gap-2 rounded-md border border-border bg-surface-2 p-2.5">
      <div class="grid min-w-0 flex-1 grid-cols-2 gap-2">{props.children}</div>
      <Show when={!props.disabled}>
        <IconButton icon="trash" label={`Убрать: ${props.label}`} onClick={() => props.onRemove()} />
      </Show>
    </div>
  );
}

/** Вид госномера и сам номер. Вид определяется по уже введённому номеру, его можно сменить — номер перестроится по шаблону */
export function PlateField(props: { value: string; onChange: (v: string) => void; disabled?: boolean; label?: string }) {
  const [kind, setKind] = createSignal<PlateKind>(detectPlateKind(props.value));
  const error = () => (props.value.trim() ? plateError(props.value, kind()) : null);
  return (
    <Field label={props.label ?? 'Госномер'} error={error() ?? undefined} hint={error() ? undefined : `Например ${PLATE_FORMATS[kind()].example}; «/» поставится сам`}>
      <div class="flex flex-col gap-1.5">
        <NativeSelect
          value={kind()}
          disabled={props.disabled}
          aria-label="Вид госномера"
          onChange={(e) => {
            const k = e.currentTarget.value as PlateKind;
            setKind(k);
            props.onChange(maskPlate(props.value, k));
          }}
        >
          {PLATE_KINDS.map((k) => (
            <option value={k}>{PLATE_FORMATS[k].label}</option>
          ))}
        </NativeSelect>
        <Input
          type="text"
          value={props.value}
          maxLength={15}
          disabled={props.disabled}
          placeholder={PLATE_FORMATS[kind()].example}
          autocapitalize="characters"
          autocomplete="off"
          onInput={masked((raw) => maskPlate(raw, kind()), props.onChange)}
          onBlur={() => {
            const f = formatPlate(props.value, kind());
            if (f !== props.value) props.onChange(f);
          }}
        />
      </div>
    </Field>
  );
}

/** VIN: 17 знаков, счётчик; год выпуска не сходится с 10-м знаком VIN — предупреждение (не у всех производителей он кодирует год) */
export function VinField(props: { value: string; onChange: (v: string) => void; disabled?: boolean; carYear?: number | null }) {
  const years = () => (props.value.length === 17 && props.carYear ? vinModelYears(props.value).filter((y) => y >= 1990 && y <= new Date().getFullYear() + 1) : []);
  const mismatch = () => years().length > 0 && !years().some((y) => Math.abs(y - (props.carYear ?? 0)) <= 1);
  return (
    <Field label="VIN" hint={mismatch() ? undefined : `${props.value.length}/17 · латиница и цифры, без I, O, Q`}>
      <div class="flex flex-col gap-1">
        <Input type="text" value={props.value} maxLength={17} disabled={props.disabled} autocapitalize="characters" autocomplete="off" placeholder="XWB5M31BDCA084597" onInput={masked(maskVin, props.onChange)} />
        <Show when={mismatch()}>
          <span class="text-[13px] text-[color:var(--warn,#d99a00)]">
            По VIN (10-й знак «{props.value.charAt(9)}») модельный год {years().join(' или ')}, а указан {props.carYear}. Проверьте год выпуска и VIN по техпаспорту.
          </span>
        </Show>
      </div>
    </Field>
  );
}

/** Техпаспорт: серия (до 3 латинских букв) и номер (до 7 цифр), пробел ставится сам */
export function TechPassportField(props: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Field label="Техпаспорт" hint="Например AAF 1234567; пробел поставится сам">
      <Input type="text" value={props.value} maxLength={11} disabled={props.disabled} autocapitalize="characters" autocomplete="off" placeholder="AAF 1234567" onInput={masked(maskTechPassport, props.onChange)} />
    </Field>
  );
}

/** Номер двигателя: как в техпаспорте — цифры, у иномарок и буквы */
export function EngineNumberField(props: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Field label="Номер двигателя" hint="Цифры; у иномарок бывают и буквы (F16D3 123456)">
      <Input type="text" value={props.value} maxLength={25} disabled={props.disabled} autocapitalize="characters" autocomplete="off" onInput={masked(maskEngineNumber, props.onChange)} />
    </Field>
  );
}

/** Владелец: не меньше двух слов, только буквы; ошибка показывается, когда человек ушёл из поля, а не посреди набора */
export function OwnerNameField(props: { value: string; onChange: (v: string) => void; disabled?: boolean; hint?: string }) {
  const [touched, setTouched] = createSignal(false);
  const error = () => (touched() ? ownerNameError(props.value) : null);
  return (
    <Field label="Владелец автомобиля" hint={error() ? undefined : (props.hint ?? 'Если не совпадает с заказчиком')} error={error() ?? undefined}>
      <Input type="text" value={props.value} maxLength={120} disabled={props.disabled} onInput={(e) => props.onChange(e.currentTarget.value)} onBlur={() => setTouched(true)} />
    </Field>
  );
}
