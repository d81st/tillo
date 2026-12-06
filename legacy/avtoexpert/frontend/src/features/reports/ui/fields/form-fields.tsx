import type { Control, FieldPath, FieldValues } from 'react-hook-form';
import { Checkbox } from '@/components/ui/checkbox';
import { Combobox, type ComboboxGroup, type ComboboxOption } from '@/components/ui/combobox';
import { DatePicker } from '@/components/ui/date-picker';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';

/**
 * Поля форм мастера на компонентах shadcn. Каждое — один `FormField`
 * (Controller): подписка только на своё значение, подпись, подсказка и
 * ошибка в едином виде.
 */

interface BaseProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
  label: React.ReactNode;
  required?: boolean;
  description?: React.ReactNode;
  className?: string;
}

const Required = () => <span className="text-destructive"> *</span>;

/** Список с поиском и своим значением (модель, цвет, производитель…). */
export function ComboboxField<T extends FieldValues>({
  control,
  name,
  label,
  required,
  description,
  className,
  options,
  groups,
  placeholder,
  allowCustom = true,
  transform,
}: BaseProps<T> & {
  options: readonly ComboboxOption[];
  /** Заголовки внутри списка. Если заданы, плоский `options` в список не идёт. */
  groups?: readonly ComboboxGroup[];
  placeholder?: string;
  allowCustom?: boolean;
  transform?: (raw: string) => string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FormItem className={className}>
          <FormLabel>
            {label}
            {required && <Required />}
          </FormLabel>
          <FormControl>
            <Combobox
              value={field.value ?? ''}
              onChange={field.onChange}
              onBlur={field.onBlur}
              options={options}
              groups={groups}
              placeholder={placeholder}
              allowCustom={allowCustom}
              invalid={Boolean(fieldState.error)}
              transform={transform}
            />
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** Дата: календарь shadcn, значение 'YYYY-MM-DD'. */
export function DateField<T extends FieldValues>({
  control,
  name,
  label,
  required,
  description,
  className,
  toDate,
}: BaseProps<T> & { toDate?: Date }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FormItem className={className}>
          <FormLabel>
            {label}
            {required && <Required />}
          </FormLabel>
          <FormControl>
            <DatePicker
              value={field.value ?? ''}
              onChange={field.onChange}
              onBlur={field.onBlur}
              invalid={Boolean(fieldState.error)}
              toDate={toDate}
            />
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** Флажок с подписью справа. */
export function CheckboxField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  className,
}: BaseProps<T>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={cn('flex flex-row items-start gap-3', className)}>
          <FormControl>
            <Checkbox
              checked={Boolean(field.value)}
              onCheckedChange={(v) => field.onChange(v === true)}
              className="mt-0.5"
            />
          </FormControl>
          <div className="space-y-1 leading-none">
            <FormLabel className="font-normal">{label}</FormLabel>
            {description && <FormDescription>{description}</FormDescription>}
          </div>
        </FormItem>
      )}
    />
  );
}

/**
 * Выбор одного варианта (RadioGroup). Значения вариантов — строки или
 * логические; RadioGroup работает со строками, поэтому они переводятся.
 */
export function RadioField<T extends FieldValues, V extends string | boolean>({
  control,
  name,
  label,
  required,
  description,
  className,
  options,
}: BaseProps<T> & { options: readonly { value: V; label: string }[] }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>
            {label}
            {required && <Required />}
          </FormLabel>
          <FormControl>
            <RadioGroup
              className="flex flex-wrap gap-x-6 gap-y-2 pt-1"
              value={field.value === undefined || field.value === null ? '' : String(field.value)}
              onValueChange={(v) => {
                const opt = options.find((o) => String(o.value) === v);
                if (opt) field.onChange(opt.value);
              }}
            >
              {options.map((o) => {
                const id = `${String(name)}-${String(o.value)}`;
                return (
                  <div key={String(o.value)} className="flex items-center gap-2">
                    <RadioGroupItem value={String(o.value)} id={id} />
                    <Label htmlFor={id} className="font-normal cursor-pointer">
                      {o.label}
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
