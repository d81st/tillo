/** @jsxImportSource solid-js */
import { createSignal, createUniqueId, For, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { tabsListBar, tabsListChips, tabsTriggerBar, tabsTriggerChips } from '../../../components/ui/classes';

export interface TabItem {
  value: string;
  label: JSX.Element;
}

/**
 * Вкладки (как components/ui/tabs.tsx на Radix Tabs): те же роли tablist / tab / tabpanel, атрибуты и классы.
 * Клавиатура как у Radix: стрелки влево-вправо (по кругу), Home и End переводят фокус и сразу открывают вкладку.
 * Tab попадает на строку вкладок, и она передаёт фокус выбранной; после первого касания вкладка, на которой был фокус,
 * сама остаётся в порядке Tab (у остальных tabindex=-1). Нажатие открывает вкладку сразу (mousedown, как у Radix),
 * Enter и пробел — с клавиатуры.
 * bar — плашка с равными вкладками; chips — «таблетки» (Настройки). Содержимое — только у открытой вкладки:
 * у закрытых панель есть, но пустая и скрытая.
 */
export function Tabs(props: {
  value: string;
  onChange: (value: string) => void;
  items: TabItem[];
  variant?: 'bar' | 'chips';
  class?: string;
  /** Без строки вкладок (вкладка одна) */
  hideList?: boolean;
  listClass?: string;
  listLabel?: string;
  listRef?: (el: HTMLDivElement) => void;
  /** Классы панели вкладки */
  contentClass?: (value: string) => string | undefined;
  /** Содержимое открытой вкладки */
  children: (value: string) => JSX.Element;
}) {
  const base = createUniqueId();
  const id = (kind: 'trigger' | 'content', v: string) => `tabs-${base}-${kind}-${v}`;
  const variant = () => props.variant ?? 'bar';
  let list: HTMLDivElement | undefined;
  // Вкладка — «остановка» Tab: до первого касания нет ни одной (фокус принимает сама строка), потом — последняя в фокусе
  const [stop, setStop] = createSignal<string | null>(null);
  // Shift+Tab с вкладки уходит назад мимо строки (иначе строка вернула бы фокус на вкладку)
  const [backOut, setBackOut] = createSignal(false);

  const triggers = () => [...(list?.querySelectorAll<HTMLButtonElement>('[role=tab]:not([disabled])') ?? [])];
  const onKeyDown = (e: KeyboardEvent) => {
    const all = triggers();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const next = e.key === 'ArrowRight' ? (i + 1) % all.length : e.key === 'ArrowLeft' ? (i - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    all[next].focus();
  };

  return (
    <div dir="ltr" data-orientation="horizontal" class={props.class}>
      <Show when={!props.hideList}>
        <div
          ref={(el) => {
            list = el;
            props.listRef?.(el);
          }}
          role="tablist"
          aria-orientation="horizontal"
          aria-label={props.listLabel}
          data-slot="tabs-list"
          data-variant={variant()}
          data-orientation="horizontal"
          class={cn(variant() === 'bar' ? tabsListBar : tabsListChips, props.listClass)}
          tabIndex={backOut() ? -1 : 0}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && e.shiftKey) setBackOut(true);
            onKeyDown(e);
          }}
          onFocusOut={() => setBackOut(false)}
          onFocus={(e) => {
            // Фокус пришёл на саму строку (по Tab) — передать выбранной вкладке
            if (e.target !== e.currentTarget) return;
            (triggers().find((b) => b.getAttribute('aria-selected') === 'true') ?? triggers()[0])?.focus();
          }}
        >
          <For each={props.items}>
            {(t) => {
              const on = () => props.value === t.value;
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={on()}
                  aria-controls={id('content', t.value)}
                  data-state={on() ? 'active' : 'inactive'}
                  id={id('trigger', t.value)}
                  tabIndex={stop() === t.value ? 0 : -1}
                  data-orientation="horizontal"
                  data-slot="tabs-trigger"
                  class={variant() === 'bar' ? tabsTriggerBar : tabsTriggerChips}
                  onMouseDown={(e) => {
                    setStop(t.value);
                    // Как у Radix: левая кнопка без Ctrl открывает вкладку сразу; иначе — только фокус
                    if (e.button === 0 && !e.ctrlKey) props.onChange(t.value);
                    else e.preventDefault();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') props.onChange(t.value);
                  }}
                  onFocus={() => {
                    setStop(t.value);
                    if (!on()) props.onChange(t.value);
                  }}
                >
                  {t.label}
                </button>
              );
            }}
          </For>
        </div>
      </Show>
      <For each={props.items}>
        {(t) => {
          const on = () => props.value === t.value;
          return (
            <div
              data-state={on() ? 'active' : 'inactive'}
              data-orientation="horizontal"
              role="tabpanel"
              aria-labelledby={id('trigger', t.value)}
              hidden={!on()}
              id={id('content', t.value)}
              tabIndex={0}
              data-slot="tabs-content"
              class={cn('outline-none', props.contentClass?.(t.value))}
            >
              <Show when={on()}>{props.children(t.value)}</Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}
