/** @jsxImportSource solid-js */
import { createEffect, Index, on, splitProps, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { Input } from '../../components/ui/parts.solid';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group.solid';
import { CHIP_TONE, chipsScroll } from '../../../shared/ui/classes';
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
