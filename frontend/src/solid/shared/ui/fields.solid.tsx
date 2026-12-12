/** @jsxImportSource solid-js */
import { children, createEffect, createSignal, createUniqueId, Index, on, Show, splitProps, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { Input, Switch as UiSwitch } from '../../components/ui/parts.solid';
import { createFieldLink, FieldContext, FieldDescription, FieldError, FieldRoot, InputGroup, InputGroupAddon, InputGroupInput, Label } from '../../components/ui/form.solid';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group.solid';
import { CHIP_TONE, chipsScroll, moneyAddon, moneyInput, segmentCount, segmentedBlock } from '../../../shared/ui/classes';
import { formatDuration, formatNumber, parseMoney } from '../../../shared/format';
import * as cls from '../../../shared/ui/classes';
import { stepTo } from '../../../shared/ui/step';
import { Icon } from '../icons.solid';

export { chipsScroll, fieldMsg, formRow, formStack } from '../../../shared/ui/classes';

/** Поле поиска с лупой слева; class — для обёртки, остальное уходит в <input> */
export function SearchBox(props: JSX.InputHTMLAttributes<HTMLInputElement>) {
  const [local, rest] = splitProps(props, ['class', 'type']);
  return (
    <div class={cn('relative', local.class)}>
      <Icon name="search" size={16} class="pointer-events-none absolute top-1/2 left-3 [transform:translateY(-50%)] text-faint" />
      <Input type={local.type ?? 'search'} class="pl-10" {...rest} />
    </div>
  );
}

/** Если выбранная «таблетка» в прокручиваемой строке не видна целиком — прокрутить к ней */
export function scrollToActive(box: HTMLElement | undefined) {
  const active = box?.querySelector<HTMLElement>('[data-state=on],[data-state=active]');
  if (!active || !box || box.scrollWidth <= box.clientWidth) return;
  const left = active.offsetLeft - box.offsetLeft;
  if (left < box.scrollLeft || left + active.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollTo({ left: left - 12, behavior: 'smooth' });
}

const key = (v: string | number) => `v:${v}`;

/** Фильтры-«таблетки» (как Chips в shared/ui/fields.tsx); значение — строка или число */
export function Chips<T extends string | number>(props: {
  options: Array<{ value: T; label: JSX.Element; tone?: 'danger' | 'warning' }>;
  value: T | null;
  onChange: (v: T) => void;
  class?: string;
  /** Фильтры вверху страницы: на телефоне — одной строкой с прокруткой, а не «лесенкой» в три ряда */
  scroll?: boolean;
}) {
  let box: HTMLDivElement | undefined;
  createEffect(on(() => props.value, () => props.scroll && scrollToActive(box)));
  return (
    <ToggleGroup
      ref={(el) => (box = el)}
      variant="chips"
      value={props.value === null ? '' : key(props.value)}
      onValueChange={(v) => {
        const o = props.options.find((x) => key(x.value) === v);
        if (o) props.onChange(o.value);
      }}
      class={cn(props.scroll && chipsScroll, props.class)}
    >
      {/* По месту, а не по объекту: новый список с теми же фильтрами не пересоздаёт кнопки (фокус и прокрутка остаются) */}
      <Index each={props.options}>
        {(o) => (
          <ToggleGroupItem value={key(o().value)} class={o().tone && CHIP_TONE[o().tone!]}>
            {o().label}
          </ToggleGroupItem>
        )}
      </Index>
    </ToggleGroup>
  );
}

/**
 * Поле формы (как Field в shared/ui/fields.tsx): подпись, само поле, подсказка или ошибка.
 * Поле ввода внутри само привязывается к подписи (for/id); без поля ввода (переключатель, «таблетки») обёртка —
 * группа, подписанная через aria-labelledby.
 */
export function Field(props: { label?: JSX.Element; error?: string; hint?: JSX.Element; children: JSX.Element; class?: string; group?: boolean }) {
  const uid = createUniqueId();
  const labelId = `${uid}-label`;
  const link = createFieldLink(uid);
  // Дети создаются здесь, до разметки поля: поле ввода успевает занять номер подписи. group — несколько полей
  // ввода под одной подписью (игроки команды): подпись называет группу, а не первое поле
  const control = children(() => <FieldContext.Provider value={props.group ? undefined : link.ctx}>{props.children}</FieldContext.Provider>);
  return (
    <FieldRoot
      invalid={!!props.error}
      class={props.class}
      data-field-error={props.error ? '' : undefined}
      role={link.claimed() ? undefined : 'group'}
      aria-labelledby={!link.claimed() && props.label ? labelId : undefined}
    >
      <Show when={props.label}>
        <Label id={labelId} for={link.claimed() ? uid : undefined}>
          {props.label}
        </Label>
      </Show>
      {control()}
      <Show when={props.error} fallback={<Show when={props.hint}>{<FieldDescription>{props.hint}</FieldDescription>}</Show>}>
        <FieldError>{props.error}</FieldError>
      </Show>
    </FieldRoot>
  );
}

/**
 * Раскрываемый блок редких полей формы (как MoreFields у React на Radix Collapsible): кнопка с aria-expanded
 * и aria-controls, закрытое содержимое не рисуется (сам блок остаётся, скрытый).
 */
export function MoreFields(props: { label: string; summary?: string; defaultOpen?: boolean; children: JSX.Element }) {
  const [open, setOpen] = createSignal(!!props.defaultOpen);
  const id = createUniqueId();
  const state = () => (open() ? 'open' : 'closed');
  return (
    <div data-state={state()} class="rounded-md border border-border">
      <button type="button" aria-controls={id} aria-expanded={open()} data-state={state()} class="flex min-h-12 w-full items-center gap-2 px-3 text-left" onClick={() => setOpen(!open())}>
        <span class="min-w-0 flex-1">
          <span class="block font-semibold">{props.label}</span>
          <Show when={!open() && props.summary}>
            <span class="block truncate text-[13px] text-muted-foreground">{props.summary}</span>
          </Show>
        </span>
        <Icon name="chevronDown" size={20} class={cn('text-muted-foreground [transition:transform_0.2s]', open() && 'rotate-180')} />
      </button>
      {/* Как у Radix: блок есть всегда (на него ссылается aria-controls), закрытый — пустой и hidden */}
      <div data-state={state()} id={id} hidden={!open()} class="flex flex-col gap-2.5 px-3 pb-3">
        <Show when={open()}>{props.children}</Show>
      </div>
    </div>
  );
}

/** Итог к оплате крупно (как TotalDue в shared/ui/fields.tsx) */
export function TotalDue(props: { label: JSX.Element; value: JSX.Element }) {
  return (
    <div class={cls.totalDue}>
      <span class={cls.totalDueLabel}>{props.label}</span>
      <span class={cls.totalDueValue}>{props.value}</span>
    </div>
  );
}

/** Ввод суммы с разделителями разрядов: «150 000» */
export function MoneyInput(props: { value: number | null; onChange: (v: number | null) => void; placeholder?: string; autofocus?: boolean; id?: string; disabled?: boolean }) {
  return (
    <InputGroup>
      <InputGroupInput
        id={props.id}
        type="text"
        class={moneyInput}
        inputmode="numeric"
        autocomplete="off"
        value={props.value === null ? '' : formatNumber(props.value)}
        placeholder={props.placeholder ?? '0'}
        // Как autoFocus у React: фокус сразу при появлении (атрибут в разметку не пишется)
        ref={(el) => props.autofocus && queueMicrotask(() => el.focus())}
        disabled={props.disabled}
        onInput={(e) => {
          const v = parseMoney(e.currentTarget.value);
          const next = v === null ? null : Math.min(v, 999_999_999);
          props.onChange(next);
          // Поле всегда показывает число с разрядами (как у React: значение — из состояния)
          const shown = next === null ? '' : formatNumber(next);
          if (e.currentTarget.value !== shown) e.currentTarget.value = shown;
        }}
      />
      <InputGroupAddon class={moneyAddon}>сум</InputGroupAddon>
    </InputGroup>
  );
}

/** Переключатель вариантов (как Segmented): повторное нажатие на выбранный вариант не снимает выбор */
export function Segmented<T extends string>(props: {
  options: Array<{ value: T; label: JSX.Element; count?: number; disabled?: boolean }>;
  value: T;
  onChange: (v: T) => void;
  block?: boolean;
}) {
  return (
    <ToggleGroup
      value={key(props.value)}
      onValueChange={(v) => {
        const o = props.options.find((x) => key(x.value) === v);
        if (o) props.onChange(o.value);
      }}
      class={props.block ? segmentedBlock : undefined}
    >
      {/* Index, а не For: варианты часто собираются заново (новые объекты) — кнопка с фокусом должна остаться той же */}
      <Index each={props.options}>
        {(o) => (
          <ToggleGroupItem value={key(o().value)} disabled={o().disabled}>
            {o().label}
            <Show when={o().count !== undefined}>
              <span class={segmentCount}>{o().count}</span>
            </Show>
          </ToggleGroupItem>
        )}
      </Index>
    </ToggleGroup>
  );
}

/** Шаг длинной формы (как FormStep в shared/ui/fields.tsx): номер, название, пометка справа */
export function FormStep(props: { n: number; title: JSX.Element; aside?: JSX.Element; children: JSX.Element }) {
  return (
    <section class={cls.formStep} data-slot="form-step">
      <div class={cls.formStepHead}>
        <span class={cls.formStepNum} aria-hidden="true">
          {props.n}
        </span>
        <b class={cls.formStepTitle}>{props.title}</b>
        <Show when={props.aside}>
          <span class={cls.formStepAside}>{props.aside}</span>
        </Show>
      </div>
      {props.children}
    </section>
  );
}

/** Строка с переключателем (как Switch в shared/ui/fields.tsx): тап по всей строке переключает */
export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label: JSX.Element; description?: JSX.Element; disabled?: boolean }) {
  return (
    <label data-slot="switch-row" class={cn(cls.switchRow, props.disabled && cls.switchRowDisabled)}>
      <span class={cls.switchRowText}>
        <span class={cls.switchRowLabel}>{props.label}</span>
        <Show when={props.description}>
          <span class={cls.switchRowDesc}>{props.description}</span>
        </Show>
      </span>
      <UiSwitch checked={props.checked} disabled={props.disabled} onCheckedChange={props.onChange} />
    </label>
  );
}

/**
 * Целое число с кнопками «−» и «+» (как NumberStepper в shared/ui/steppers.tsx). Значение — строкой, как в поле:
 * пока человек печатает, поле может быть пустым. Подпись поля называет группу (поле ввода номер подписи не берёт).
 */
export function NumberStepper(props: { value: string; onChange: (v: string) => void; min?: number; max?: number; step?: number; suffix?: string; disabled?: boolean; label?: string }) {
  const min = () => props.min ?? 0;
  const max = () => props.max ?? 1_000_000;
  const n = () => Number(props.value);
  const ok = () => props.value.trim() !== '' && Number.isFinite(n());
  const clamp = (x: number) => Math.min(max(), Math.max(min(), x));
  const set = (x: number) => props.onChange(String(clamp(x)));
  // Пустое поле считаем нулём (или ближайшей границей): «+» на пустом поле даёт 1, а не 0
  const base = () => (ok() ? n() : clamp(0));
  return (
    <FieldContext.Provider value={undefined}>
      <div data-stepper="true" class={cn(cls.stepperRoot, props.disabled && cls.stepperDisabled)}>
        <button type="button" class={cls.stepperBtn} aria-label="Меньше" disabled={props.disabled || (ok() && n() <= min())} onClick={() => set(stepTo(base(), props.step ?? 1, -1))}>
          <Icon name="minus" size={20} />
        </button>
        <InputGroup class="@container flex-1">
          <InputGroupInput
            type="text"
            class={cn(cls.stepperInput, props.suffix && cls.stepperInputSuffix)}
            inputMode="numeric"
            value={props.value}
            disabled={props.disabled}
            aria-label={props.label}
            onInput={(e) => {
              const v = e.currentTarget.value.replace(min() < 0 ? /[^\d-]/g : /\D/g, '').slice(0, 9);
              // Поле показывает ровно то, что принято (как управляемое поле React)
              if (v !== e.currentTarget.value) e.currentTarget.value = v;
              props.onChange(v);
            }}
          />
          <Show when={props.suffix}>
            <InputGroupAddon class={cls.stepperSuffix}>{props.suffix}</InputGroupAddon>
          </Show>
        </InputGroup>
        <button type="button" class={cls.stepperBtn} aria-label="Больше" disabled={props.disabled || (ok() && n() >= max())} onClick={() => set(stepTo(base(), props.step ?? 1, 1))}>
          <Icon name="plus" size={20} />
        </button>
      </div>
    </FieldContext.Provider>
  );
}

/**
 * Длительность с кнопками «−» и «+» (как DurationStepper в shared/ui/steppers.tsx): «2 ч 30 мин», шаг step минут.
 * Быстрые варианты (1 ч, 2 ч…) — чипами рядом; здесь — точная подстройка.
 */
export function DurationStepper(props: { value: number | null; onChange: (v: number) => void; min?: number; max?: number; step?: number; disabled?: boolean }) {
  const min = () => props.min ?? 15;
  const max = () => props.max ?? 1440;
  const step = () => props.step ?? 30;
  const v = () => props.value ?? 0;
  const set = (x: number) => props.onChange(Math.min(max(), Math.max(min(), x)));
  return (
    <div data-stepper="true" class={cn(cls.stepperRoot, props.disabled && cls.stepperDisabled)}>
      <button type="button" class={cls.stepperBtn} aria-label={`Меньше на ${step()} мин`} disabled={props.disabled || v() <= min()} onClick={() => set(props.value === null ? min() : stepTo(v(), step(), -1))}>
        <Icon name="minus" size={20} />
      </button>
      <InputGroup class="flex-1 justify-center text-[17px] font-bold tabular-nums" aria-live="polite">
        {props.value === null ? '—' : formatDuration(props.value)}
      </InputGroup>
      <button type="button" class={cls.stepperBtn} aria-label={`Больше на ${step()} мин`} disabled={props.disabled || v() >= max()} onClick={() => set(props.value === null ? min() : stepTo(v(), step(), 1))}>
        <Icon name="plus" size={20} />
      </button>
    </div>
  );
}
