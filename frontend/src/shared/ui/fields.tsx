import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Field as FieldRoot, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { NativeSelect } from '@/components/ui/native-select';
import { Switch as UiSwitch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { formatNumber, parseMoney } from '../format';
import { Icon } from '../icons';

/* ============================== Формы ============================== */

/** Колонка полей формы */
export const formStack = 'flex flex-col gap-3.5';
/** Два поля в строку. Класс form-row — только метка: внутри неё кнопки «−/+» степпера уже (in-[.form-row]:) */
export const formRow = 'form-row grid grid-cols-2 gap-2.5';
/** Поиск + сортировка: на телефоне друг под другом, шире — в строку */
export const filterRow = 'grid grid-cols-[minmax(0,1fr)] gap-2.5 min-[560px]:grid-cols-[minmax(0,1fr)_minmax(180px,240px)]';
/** Текст ошибки под полем или над кнопками */
export const fieldMsg = 'text-[13px] text-money-out';

/** Поле поиска с лупой слева; className — для обёртки, остальное уходит в <input> */
export function SearchBox({ className, type = 'search', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={cn('relative', className)}>
      <Icon name="search" size={16} className="pointer-events-none absolute top-1/2 left-3 [transform:translateY(-50%)] text-faint" />
      <Input type={type} className="pl-10" {...props} />
    </div>
  );
}

/** Поля, к которым подпись привязывается по id: тап по подписи ставит курсор в поле */
const LABELABLE: unknown[] = ['input', 'select', 'textarea', Input, Textarea, NativeSelect];

/**
 * Поле формы на shadcn Field: подпись (Label), само поле, подсказка или ошибка.
 * Одиночному полю ввода подпись привязывается через htmlFor/id; группа кнопок подписывается через aria-labelledby.
 */
/**
 * Шаг длинной формы: номер в кружке и заголовок. Форма читается сверху вниз по шагам
 * («1 Время → 2 Клиент → 3 Оплата»), глаз не прыгает по полям.
 */
export function FormStep({ n, title, aside, children }: { n: number; title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5" data-slot="form-step">
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-[12.5px] font-bold text-white" aria-hidden="true">
          {n}
        </span>
        <b className="min-w-0 flex-1 text-[15px]">{title}</b>
        {aside && <span className="shrink-0 text-[13px] text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/**
 * Редкие поля — свёрнуты под одной строкой («Дополнительно: клиент, комментарий»).
 * Открыто сразу, если там уже что-то заполнено; иначе не мешает обычному сценарию.
 */
export function MoreFields({ label, summary, defaultOpen, children }: { label: string; summary?: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-md border border-border">
      <CollapsibleTrigger className="flex min-h-12 w-full items-center gap-2 px-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{label}</span>
          {!open && summary && <span className="block truncate text-[13px] text-muted-foreground">{summary}</span>}
        </span>
        <Icon name="chevronDown" size={20} className={cn('text-muted-foreground [transition:transform_0.2s]', open && 'rotate-180')} />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2.5 px-3 pb-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}

export function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label?: ReactNode;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const uid = useId();
  const control = isValidElement<{ id?: string }>(children) && (LABELABLE.includes(children.type) || children.type === MoneyInput) ? children : null;
  const controlId = control ? (control.props.id ?? uid) : undefined;
  const labelId = `${uid}-label`;
  return (
    <FieldRoot
      invalid={!!error}
      className={className}
      data-field-error={error ? '' : undefined}
      role={control ? undefined : 'group'}
      aria-labelledby={!control && label ? labelId : undefined}
    >
      {label && (
        <FieldLabel id={labelId} htmlFor={controlId}>
          {label}
        </FieldLabel>
      )}
      {control ? cloneElement(control, { id: controlId }) : children}
      {error ? <FieldError>{error}</FieldError> : hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </FieldRoot>
  );
}

/** Ввод суммы с разделителями разрядов: «150 000» */
/** Итог крупно на голубой плашке: «Итого к оплате · 150 000 сум» */
export function TotalDue({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2.5 rounded-md bg-[var(--accent-soft)] px-3.5 py-3 max-[601px]:p-3">
      <span className="font-bold whitespace-nowrap">{label}</span>
      <span className="font-mono text-[22px] font-extrabold tracking-[-0.01em] whitespace-nowrap tabular-nums max-[601px]:text-[clamp(17px,5.2vw,22px)]">{value}</span>
    </div>
  );
}

export function MoneyInput({
  value,
  onChange,
  placeholder = '0',
  autoFocus,
  id,
  disabled,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        type="text"
        className="font-mono text-[17px] font-semibold tracking-[-0.01em] tabular-nums"
        inputMode="numeric"
        autoComplete="off"
        value={value === null ? '' : formatNumber(value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(e) => {
          const v = parseMoney(e.target.value);
          onChange(v === null ? null : Math.min(v, 999_999_999));
        }}
      />
      <InputGroupAddon className="pr-3">сум</InputGroupAddon>
    </InputGroup>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label data-slot="switch-row" className={cn('flex min-h-[var(--tap)] cursor-pointer items-center gap-3 py-1.5', disabled && 'cursor-not-allowed opacity-55')}>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold">{label}</span>
        {description && <span className="text-[13px] text-muted-foreground">{description}</span>}
      </span>
      <UiSwitch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

/** Значение варианта для Radix: пустая строка у Radix — «ничего не выбрано», поэтому с префиксом («Все» = '' тоже выбирается) */
const key = (v: string | number) => `v:${v}`;

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  block,
}: {
  options: Array<{ value: T; label: ReactNode; count?: number; disabled?: boolean }>;
  value: T;
  onChange: (v: T) => void;
  block?: boolean;
}) {
  return (
    <ToggleGroup
      type="single"
      value={key(value)}
      // Повторное нажатие на выбранный вариант не снимает выбор
      onValueChange={(v) => {
        const o = options.find((x) => key(x.value) === v);
        if (o) onChange(o.value);
      }}
      // Во всю ширину: варианты в одну строку и равной ширины; не помещаются — листаются, а не переносятся «лесенкой»
      className={
        block
          ? 'grid w-full auto-cols-[minmax(max-content,1fr)] grid-flow-col [&>*]:px-1.5 max-[401px]:[&>*]:px-1 max-[401px]:[&>*]:text-[13px]'
          : undefined
      }
    >
      {options.map((o) => (
        <ToggleGroupItem key={o.value} value={key(o.value)} disabled={o.disabled}>
          {o.label}
          {o.count !== undefined && (
            <span className="rounded-full bg-[rgba(255,255,255,0.12)] px-1.5 text-[12px] opacity-80 in-data-[theme=light]:bg-[rgba(0,0,0,0.08)]">{o.count}</span>
          )}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** На телефоне — одной строкой с прокруткой до краёв экрана (в окне — до краёв окна), края тают */
export const chipsScroll = [
  'max-[721px]:-mx-3 max-[721px]:scroll-px-3 max-[721px]:flex-nowrap max-[721px]:overflow-x-auto max-[721px]:px-3 max-[721px]:[scrollbar-width:none] max-[721px]:[&>*]:shrink-0',
  'max-[721px]:[-webkit-mask-image:linear-gradient(90deg,transparent_0,#000_14px,#000_calc(100%_-_28px),transparent)] max-[721px]:[mask-image:linear-gradient(90deg,transparent_0,#000_14px,#000_calc(100%_-_28px),transparent)]',
  'max-[721px]:in-data-[slot=sheet]:-mx-[18px] max-[721px]:in-data-[slot=sheet]:px-[18px]',
];
const CHIP_TONE = {
  warning: 'data-[state=off]:border-[rgba(242,179,61,0.4)] data-[state=off]:text-money-debt',
  danger: 'data-[state=off]:border-[rgba(255,93,93,0.4)] data-[state=off]:text-money-out',
} as const;

/** Если выбранная «таблетка» в прокручиваемой строке не видна целиком — прокрутить к ней */
export function useScrollToActive(ref: React.RefObject<HTMLElement>, on: boolean, dep: unknown) {
  useEffect(() => {
    if (!on) return;
    const box = ref.current;
    const active = box?.querySelector<HTMLElement>('[data-state=on],[data-state=active]');
    if (!active || !box || box.scrollWidth <= box.clientWidth) return;
    const left = active.offsetLeft - box.offsetLeft;
    if (left < box.scrollLeft || left + active.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollTo({ left: left - 12, behavior: 'smooth' });
  }, [ref, on, dep]);
}

/** Фильтры-«таблетки» на shadcn ToggleGroup (variant="chips"); значение — строка или число */
export function Chips<T extends string | number>({
  options,
  value,
  onChange,
  scroll,
  className,
}: {
  options: Array<{ value: T; label: ReactNode; tone?: 'danger' | 'warning' }>;
  value: T | null;
  onChange: (v: T) => void;
  className?: string;
  /** Фильтры вверху страницы: на телефоне — одной строкой с прокруткой, а не «лесенкой» в три ряда */
  scroll?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollToActive(ref, !!scroll, value);
  return (
    <ToggleGroup
      ref={ref}
      type="single"
      variant="chips"
      value={value === null ? '' : key(value)}
      // Повторное нажатие на выбранный фильтр не снимает выбор
      onValueChange={(v) => {
        const o = options.find((x) => key(x.value) === v);
        if (o) onChange(o.value);
      }}
      className={cn(scroll && chipsScroll, className)}
    >
      {options.map((o) => (
        <ToggleGroupItem key={key(o.value)} value={key(o.value)} className={o.tone && CHIP_TONE[o.tone]}>
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
