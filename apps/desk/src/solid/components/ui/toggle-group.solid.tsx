/** @jsxImportSource solid-js */
import { createContext, createSignal, splitProps, useContext, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { toggleGroupVariants, toggleItemVariants } from '@/components/ui/classes';

/**
 * Группа переключателей с одним выбором — разметка и клавиатура как у Radix ToggleGroup (components/ui/toggle-group.tsx):
 * группа role="radiogroup", переключатели role="radio" с data-state="on|off" (на него завязаны классы), фокус «бегает» стрелками
 * (по кругу, Home/End), Tab заходит в группу один раз — на выбранный переключатель. Повторное нажатие выбор не снимает.
 */
type Variant = 'segmented' | 'chips';

interface Ctx {
  variant: () => Variant;
  value: () => string;
  select: (v: string) => void;
  tabStop: () => string | null;
  setTabStop: (v: string) => void;
}
const GroupContext = createContext<Ctx>();

const items = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('[data-slot=toggle-group-item]:not(:disabled)')];

export function ToggleGroup(props: {
  value: string;
  onValueChange: (v: string) => void;
  variant?: Variant;
  class?: string;
  ref?: (el: HTMLDivElement) => void;
  children: JSX.Element;
}) {
  const [tabStop, setTabStop] = createSignal<string | null>(null);
  const [tabbingOut, setTabbingOut] = createSignal(false);
  let root!: HTMLDivElement;
  const ctx: Ctx = {
    variant: () => props.variant ?? 'segmented',
    value: () => props.value,
    select: (v) => {
      if (v && v !== props.value) props.onValueChange(v);
    },
    tabStop,
    setTabStop,
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const list = items(root);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    let next: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % list.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    else if (e.key === 'Tab' && e.shiftKey) {
      // Shift+Tab с переключателя — сразу из группы, а не на саму группу
      setTabbingOut(true);
      return;
    } else return;
    e.preventDefault();
    list[next]?.focus();
  };
  // Фокус пришёл на саму группу (Tab) — переводим на выбранный переключатель или первый
  const onFocus = (e: FocusEvent) => {
    if (e.target !== root || tabbingOut()) return;
    const list = items(root);
    (list.find((b) => b.dataset.state === 'on') ?? list[0])?.focus();
  };
  return (
    <GroupContext.Provider value={ctx}>
      <div
        ref={(el) => {
          root = el;
          props.ref?.(el);
        }}
        role="radiogroup"
        dir="ltr"
        tabindex={tabbingOut() ? -1 : 0}
        style={{ outline: 'none' }}
        data-slot="toggle-group"
        data-variant={ctx.variant()}
        class={cn(toggleGroupVariants({ variant: ctx.variant() }), props.class)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={() => setTabbingOut(false)}
      >
        {props.children}
      </div>
    </GroupContext.Provider>
  );
}

export function ToggleGroupItem(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { value: string }) {
  const ctx = useContext(GroupContext)!;
  const [local, rest] = splitProps(props, ['value', 'class', 'onClick', 'onFocus']);
  const on = () => ctx.value() === local.value;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on()}
      data-state={on() ? 'on' : 'off'}
      data-slot="toggle-group-item"
      tabindex={ctx.tabStop() === local.value ? 0 : -1}
      class={cn(toggleItemVariants({ variant: ctx.variant() }), local.class)}
      onFocus={() => ctx.setTabStop(local.value)}
      onClick={() => ctx.select(local.value)}
      {...rest}
    />
  );
}
