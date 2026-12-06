import { memo, type ReactNode, useEffect, useRef } from 'react';
import {
  type Control,
  type FieldValues,
  type Path,
  type RegisterOptions,
  useFormContext,
  useWatch,
} from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { FieldError, useFieldErrorMessage, useIsolatedField } from '@/shared/form/useIsolatedField';
import { useDebouncedStoreSync } from '../../hooks/useDebouncedStoreSync';
import {
  caretAfterMask,
  formatMaskedNumber,
  maskNumberInput,
  parseMaskedNumber,
} from '../../lib/numberMask';

/**
 * Shared per-field building blocks for the Wizard steps.
 *
 * Every editable native input is registered through {@link useIsolatedField},
 * i.e. react-hook-form's uncontrolled `register`. Typing therefore never triggers
 * a parent `setState`: React batches the native DOM update in the same microtask,
 * the caret position is preserved and sibling fields are not
 * re-rendered. Validation output is confined to the sibling
 * {@link FieldError} selector, so an async validator resolving never overwrites the
 * user's current input. Each field component is memoized so a parent re-render does
 * not cascade into untouched fields.
 *
 * Radix `Select`, radio groups and other non-native controls keep using
 * `<Controller>` in the step files — `Controller` is itself a single-field selector
 * subscription and does not read the root form state.
 */

interface FieldShellProps {
  name: string;
  label: ReactNode;
  required?: boolean;
  description?: ReactNode;
  className?: string;
}

function RequiredMark() {
  return <span className="text-destructive"> *</span>;
}

export interface IsolatedTextFieldProps extends FieldShellProps {
  type?: 'text' | 'date' | 'email' | 'tel' | 'url' | 'search' | 'password';
  placeholder?: string;
  maxLength?: number;
  list?: string;
  readOnly?: boolean;
  inputClassName?: string;
  registerOptions?: RegisterOptions;
  /**
   * Live display transform applied on every input event (e.g. upper-casing a VIN).
   * Mutates the uncontrolled input value in place before react-hook-form reads it,
   * so the stored value and the visible value stay in sync without a controlled
   * `value` prop (which would otherwise reset the caret).
   */
  transformValue?: (raw: string) => string;
  /** Optional node rendered immediately after the input (e.g. a `<datalist>`). */
  afterInput?: ReactNode;
  /** Счётчик «12/17» внутри поля справа (VIN). */
  counter?: number;
}

/** Счётчик набранных знаков; подписка только на своё поле. */
function LengthCounter({ name, max }: { name: string; max: number }) {
  const { control } = useFormContext();
  const value: unknown = useWatch({ control, name });
  const length = typeof value === 'string' ? value.length : 0;
  return (
    <span
      className={cn(
        'pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs tabular-nums',
        length === max ? 'text-success' : 'text-muted-foreground',
      )}
    >
      {length}/{max}
    </span>
  );
}

/**
 * Isolated text-like field backed by an uncontrolled `register`.
 */
export const IsolatedTextField = memo(function IsolatedTextField({
  name,
  label,
  required,
  description,
  className,
  type = 'text',
  placeholder,
  maxLength,
  list,
  readOnly,
  inputClassName,
  registerOptions,
  transformValue,
  afterInput,
  counter,
}: IsolatedTextFieldProps) {
  const field = useIsolatedField(name as Path<FieldValues>, registerOptions);
  const id = `field-${name}`;
  const error = useFieldErrorMessage(name);

  return (
    <div className={cn('group/field space-y-2', className)}>
      <Label htmlFor={id} className={cn(error && 'text-destructive')}>
        {label}
        {required && <RequiredMark />}
      </Label>
      <div className="relative">
        <Input
          id={id}
          type={type}
          aria-invalid={error ? true : undefined}
          placeholder={placeholder}
          maxLength={maxLength}
          list={list}
          readOnly={readOnly}
          className={cn(counter && 'pr-14', inputClassName)}
          {...field}
          onChange={
            transformValue
              ? (e) => {
                  const el = e.target;
                  const raw = el.value;
                  const next = transformValue(raw);
                  if (next !== raw) {
                    // Курсор остаётся на месте, а не прыгает в конец поля.
                    const caret = (el.selectionStart ?? raw.length) + next.length - raw.length;
                    el.value = next;
                    const pos = Math.max(0, Math.min(next.length, caret));
                    if (el === document.activeElement) el.setSelectionRange(pos, pos);
                  }
                  void field.onChange(e);
                }
              : field.onChange
          }
        />
        {counter && <LengthCounter name={name} max={counter} />}
        <FieldError name={name} />
      </div>
      {afterInput}
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  );
});

export interface IsolatedNumberFieldProps extends FieldShellProps {
  placeholder?: string;
  parse?: 'int' | 'float';
  /** Единица внутри поля справа: «сум», «км», «н/ч», «%». */
  unit?: string;
  /** Разбивать тысячи пробелом; для годов — `false`. */
  group?: boolean;
  /** When true, an empty input resolves to `undefined`; otherwise to `0`. */
  optional?: boolean;
  /** Value an empty input resolves to. Overrides the `optional`/`0` defaults. */
  emptyValue?: number;
  readOnly?: boolean;
  inputClassName?: string;
  /** Side effect invoked with the parsed value after react-hook-form updates. */
  onValueChange?: (value: number | undefined) => void;
}

/**
 * Текст числового поля. Ноль не показываем: иначе цифры дописываются к нему
 * («0136453»); в пустом поле видна подсказка «0».
 */
const displayNumber = (v: unknown, decimals: boolean, group: boolean) =>
  v === 0 ? '' : formatMaskedNumber(v, decimals, group);

/**
 * Isolated numeric field: uncontrolled `register` with `setValueAs`, so
 * react-hook-form stores a `number`, while the input shows the mask
 * («42 000», «1,8») and keeps the caret in place while typing.
 */
export const IsolatedNumberField = memo(function IsolatedNumberField({
  name,
  label,
  required,
  description,
  className,
  placeholder,
  parse = 'int',
  unit,
  group = true,
  optional,
  emptyValue,
  readOnly,
  inputClassName,
  onValueChange,
}: IsolatedNumberFieldProps) {
  const decimals = parse === 'float';
  const setValueAs = (raw: unknown): number | undefined => {
    const parsed =
      typeof raw === 'number' ? raw : parseMaskedNumber(raw == null ? '' : String(raw));
    if (parsed === undefined || Number.isNaN(parsed)) {
      if (emptyValue !== undefined) {
        return emptyValue;
      }
      return optional ? undefined : 0;
    }
    return decimals ? parsed : Math.trunc(parsed);
  };

  const field = useIsolatedField(name as Path<FieldValues>, { setValueAs });
  const id = `field-${name}`;
  const error = useFieldErrorMessage(name);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Значение, заданное не с клавиатуры (загрузка заключения, «Подставить»),
  // react-hook-form пишет в поле как есть («125000»): приводим к маске.
  const { control } = useFormContext();
  const value = useWatch({ control, name });
  useEffect(() => {
    const el = inputRef.current;
    if (!el || el === document.activeElement) return;
    const shown = displayNumber(value, decimals, group);
    if (el.value !== shown) el.value = shown;
  }, [value, decimals, group]);

  return (
    <div className={cn('group/field space-y-2', className)}>
      <Label htmlFor={id} className={cn(error && 'text-destructive')}>
        {label}
        {required && <RequiredMark />}
      </Label>
      <div className="relative">
        <Input
          id={id}
          type="text"
          aria-invalid={error ? true : undefined}
          inputMode={decimals ? 'decimal' : 'numeric'}
          autoComplete="off"
          placeholder={placeholder ?? '0'}
          readOnly={readOnly}
          className={cn(unit && 'pr-12', inputClassName)}
          {...field}
          ref={(el) => {
            inputRef.current = el;
            field.ref(el);
          }}
          onBlur={(e) => {
            // «1,» или «1,50» после ухода из поля → «1» и «1,5».
            const parsed = setValueAs(e.target.value);
            const shown = displayNumber(parsed, decimals, group);
            if (e.target.value !== shown) e.target.value = shown;
            void field.onBlur(e);
          }}
          onChange={(e) => {
            const el = e.target;
            const raw = el.value;
            const masked = maskNumberInput(raw, decimals, group);
            if (masked !== raw) {
              const caret = caretAfterMask(raw, el.selectionStart ?? raw.length, masked);
              el.value = masked;
              el.setSelectionRange(caret, caret);
            }
            void field.onChange(e);
            onValueChange?.(setValueAs(masked));
          }}
        />
        {unit && (
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
            {unit}
          </span>
        )}
        <FieldError name={name} />
      </div>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  );
});

interface FormStoreSyncProps<T extends FieldValues> {
  control: Control<T>;
  setter: (data: T) => void;
  delay?: number;
}

/**
 * Renders nothing — it only drives the debounced Zustand store sync.
 *
 * The store sync reads every field through `useWatch`, which would re-render its
 * host on every keystroke. Mounting it in this dedicated leaf keeps that
 * whole-form subscription out of the Step component's render path, so editing a
 * field never re-renders sibling fields.
 */
function FormStoreSyncInner<T extends FieldValues>({
  control,
  setter,
  delay = 300,
}: FormStoreSyncProps<T>) {
  useDebouncedStoreSync(control, setter, delay);
  return null;
}

export const FormStoreSync = memo(FormStoreSyncInner) as typeof FormStoreSyncInner;
