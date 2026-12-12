/** @jsxImportSource solid-js */
import { children, createEffect, createUniqueId, For, Index, on, Show, splitProps, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { Input } from '../../components/ui/parts.solid';
import { createFieldLink, FieldContext, FieldDescription, FieldError, FieldRoot, InputGroup, InputGroupAddon, InputGroupInput, Label } from '../../components/ui/form.solid';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group.solid';
import { CHIP_TONE, chipsScroll, moneyAddon, moneyInput, segmentCount, segmentedBlock } from '../../../shared/ui/classes';
import { formatNumber, parseMoney } from '../../../shared/format';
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
export function Field(props: { label?: JSX.Element; error?: string; hint?: JSX.Element; children: JSX.Element; class?: string }) {
  const uid = createUniqueId();
  const labelId = `${uid}-label`;
  const link = createFieldLink(uid);
  // Дети создаются здесь, до разметки поля: поле ввода успевает занять номер подписи
  const control = children(() => <FieldContext.Provider value={link.ctx}>{props.children}</FieldContext.Provider>);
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
      <For each={props.options}>
        {(o) => (
          <ToggleGroupItem value={key(o.value)} disabled={o.disabled}>
            {o.label}
            <Show when={o.count !== undefined}>
              <span class={segmentCount}>{o.count}</span>
            </Show>
          </ToggleGroupItem>
        )}
      </For>
    </ToggleGroup>
  );
}
