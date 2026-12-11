import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { cn } from '@/lib/utils';
import { formatDuration } from '../format';
import { Icon } from '../icons';

/* ============================== Степперы ============================== */

/** «−  значение  +»: в строке из двух полей (form-row) кнопки уже */
const stepperRoot = (disabled?: boolean) => cn('flex w-full items-stretch gap-2 in-[.form-row]:gap-1.5', disabled && 'opacity-55');
const stepperBtn =
  'grid min-h-[var(--tap)] w-[var(--tap)] shrink-0 place-items-center rounded-md bg-surface-3 text-foreground enabled:active:bg-[var(--accent-soft)] enabled:active:text-primary disabled:opacity-35 in-[.form-row]:w-10';

/** Шаг к ближайшему кратному: 37 → «+5» → 40, «−5» → 35 */
function stepTo(n: number, step: number, dir: 1 | -1): number {
  return dir > 0 ? Math.floor(n / step) * step + step : Math.ceil(n / step) * step - step;
}

/**
 * Целое число с кнопками «−» и «+» (дни, проценты, штуки). Можно и напечатать.
 * Значение — строкой, как в поле ввода: пока человек печатает, поле может быть пустым.
 */
export function NumberStepper({
  value,
  onChange,
  min = 0,
  max = 1_000_000,
  step = 1,
  suffix,
  disabled,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Подпись после числа: «%», «дн.», «шт» */
  suffix?: string;
  disabled?: boolean;
  /** Для экранного диктора */
  label?: string;
}) {
  const n = Number(value);
  const ok = value.trim() !== '' && Number.isFinite(n);
  const clamp = (x: number) => Math.min(max, Math.max(min, x));
  const set = (x: number) => onChange(String(clamp(x)));
  // Пустое поле считаем нулём (или ближайшей границей): «+» на пустом остатке даёт 1, а не 0
  const base = ok ? n : clamp(0);
  return (
    <div data-stepper className={stepperRoot(disabled)}>
      <button type="button" className={stepperBtn} aria-label="Меньше" disabled={disabled || (ok && n <= min)} onClick={() => set(stepTo(base, step, -1))}>
        <Icon name="minus" size={20} />
      </button>
      <InputGroup className="@container flex-1">
        <InputGroupInput
          type="text"
          className={cn('text-center text-[17px] font-bold tabular-nums', suffix && 'px-11 @max-[121px]:px-1.5')}
          inputMode="numeric"
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(e.target.value.replace(min < 0 ? /[^\d-]/g : /\D/g, '').slice(0, 9))}
        />
        {/* В узком поле (две колонки на телефоне) подпись есть в названии поля — прячем, число по центру */}
        {suffix && <InputGroupAddon className="pointer-events-none absolute right-3 @max-[121px]:hidden">{suffix}</InputGroupAddon>}
      </InputGroup>
      <button type="button" className={stepperBtn} aria-label="Больше" disabled={disabled || (ok && n >= max)} onClick={() => set(stepTo(base, step, 1))}>
        <Icon name="plus" size={20} />
      </button>
    </div>
  );
}

/**
 * Длительность кнопками «−» / «+» с понятной записью «2 ч 30 мин» — считать в минутах не нужно.
 * Быстрые варианты (1 ч, 2 ч…) — чипами рядом; здесь — точная подстройка шагом step минут.
 */
export function DurationStepper({
  value,
  onChange,
  min = 15,
  max = 1440,
  step = 30,
  disabled,
}: {
  value: number | null;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  const v = value ?? 0;
  const set = (x: number) => onChange(Math.min(max, Math.max(min, x)));
  return (
    <div data-stepper className={stepperRoot(disabled)}>
      <button type="button" className={stepperBtn} aria-label={`Меньше на ${step} мин`} disabled={disabled || v <= min} onClick={() => set(value === null ? min : stepTo(v, step, -1))}>
        <Icon name="minus" size={20} />
      </button>
      <InputGroup className="flex-1 justify-center text-[17px] font-bold tabular-nums" aria-live="polite">
        {value === null ? '—' : formatDuration(value)}
      </InputGroup>
      <button type="button" className={stepperBtn} aria-label={`Больше на ${step} мин`} disabled={disabled || v >= max} onClick={() => set(value === null ? min : stepTo(v, step, 1))}>
        <Icon name="plus" size={20} />
      </button>
    </div>
  );
}
