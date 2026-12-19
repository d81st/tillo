import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { cn } from '@/lib/utils';
import { Icon } from '../icons';
import * as c from './classes';
import { stepTo } from './step';

/* ============================== Степперы ============================== */

const stepperRoot = (disabled?: boolean) => cn(c.stepperRoot, disabled && c.stepperDisabled);
const stepperBtn = c.stepperBtn;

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
          className={cn(c.stepperInput, suffix && c.stepperInputSuffix)}
          inputMode="numeric"
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(e.target.value.replace(min < 0 ? /[^\d-]/g : /\D/g, '').slice(0, 9))}
        />
        {/* В узком поле (две колонки на телефоне) подпись есть в названии поля — прячем, число по центру */}
        {suffix && <InputGroupAddon className={c.stepperSuffix}>{suffix}</InputGroupAddon>}
      </InputGroup>
      <button type="button" className={stepperBtn} aria-label="Больше" disabled={disabled || (ok && n >= max)} onClick={() => set(stepTo(base, step, 1))}>
        <Icon name="plus" size={20} />
      </button>
    </div>
  );
}

