import { createContext, createSignal, For, onCleanup, onMount, Show, splitProps, useContext, type JSX, type ParentProps } from 'solid-js';
import { errorText } from './api';
import { moneyInput } from './format';

/** Общие детали экрана кассы: кнопки, поля, боковая панель, сообщения (те же, что у старого экрана apps/hall/ui) */

export const cn = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');

/* ---------- Кнопка ---------- */

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:brightness-110',
  success: 'bg-in text-[#06210f] hover:brightness-110',
  secondary: 'bg-surface-2 text-foreground border border-border hover:bg-surface-3',
  ghost: 'text-muted hover:text-foreground hover:bg-surface-2',
  danger: 'bg-out-soft text-out border border-out/30 hover:bg-out/20',
};

type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  busy?: boolean;
};

export function Button(props: ButtonProps) {
  const [own, rest] = splitProps(props, ['variant', 'size', 'busy', 'class', 'children', 'disabled', 'type']);
  return (
    <button
      type={own.type ?? 'button'}
      disabled={own.disabled || own.busy}
      class={cn(
        'inline-flex items-center justify-center gap-2 rounded-[10px] font-semibold transition disabled:opacity-50',
        (own.size ?? 'md') === 'sm' && 'h-9 px-3 text-[13px] [@media(pointer:coarse)]:h-10',
        (own.size ?? 'md') === 'md' && 'h-11 px-4 text-sm',
        own.size === 'lg' && 'h-13 px-5 text-base',
        VARIANT[own.variant ?? 'secondary'],
        own.class,
      )}
      {...rest}
    >
      <Show when={own.busy}>
        <span class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      </Show>
      {own.children}
    </button>
  );
}

/* ---------- Поля ---------- */

export function Field(props: ParentProps<{ label: string; hint?: string; error?: string | null }>) {
  return (
    <label class="block">
      <span class="mb-1.5 block text-[13px] font-medium text-muted">{props.label}</span>
      {props.children}
      <Show when={props.error} fallback={<Show when={props.hint}>{(h) => <span class="mt-1 block text-[13px] text-faint">{h()}</span>}</Show>}>
        <span class="mt-1 block text-[13px] text-out">{props.error}</span>
      </Show>
    </label>
  );
}

const INPUT = 'h-11 w-full rounded-[10px] border border-border bg-surface-2 px-3 text-[15px] outline-none transition placeholder:text-faint focus:border-accent';

type InputBase = Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onInput' | 'onChange'>;

/** Текстовое поле: value и onValue — значение при каждом нажатии клавиши */
export function Input(props: InputBase & { value?: string | number; onValue?: (v: string) => void }) {
  const [own, rest] = splitProps(props, ['class', 'value', 'onValue']);
  return <input class={cn(INPUT, own.class)} value={own.value ?? ''} onInput={(e) => own.onValue?.(e.currentTarget.value)} {...rest} />;
}

/**
 * Поле с правкой текста на лету: показываем исправленное значение, даже если оно совпало с прежним
 * (иначе Solid не перерисует поле, и в нём останется лишний символ)
 */
function formatted(el: HTMLInputElement, next: string, set: (v: string) => void) {
  set(next);
  if (el.value !== next) el.value = next;
}

/** Сумма: только цифры, тысячи через пробел */
export function MoneyInput(props: InputBase & { value: string; onChange: (v: string) => void }) {
  const [own, rest] = splitProps(props, ['class', 'value', 'onChange']);
  return (
    <div class="relative">
      <input inputMode="numeric" autocomplete="off" value={own.value} onInput={(e) => formatted(e.currentTarget, moneyInput(e.currentTarget.value), own.onChange)} class={cn(INPUT, 'num pr-14', own.class)} {...rest} />
      <span class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] text-faint">сум</span>
    </div>
  );
}

/** Время суток, всегда 24 часа: «2300» само становится «23:00» */
export function TimeInput(props: InputBase & { value: string; onChange: (v: string) => void }) {
  const [own, rest] = splitProps(props, ['class', 'value', 'onChange']);
  const format = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 4);
    return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
  };
  return <input inputMode="numeric" autocomplete="off" placeholder="00:00" maxLength={5} value={own.value} onInput={(e) => formatted(e.currentTarget, format(e.currentTarget.value), own.onChange)} class={cn(INPUT, 'num', own.class)} {...rest} />;
}

const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%238b93a5' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E")`;

/** Выпадающий список: value и onValue — строка выбранного варианта */
export function Select(props: Omit<JSX.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'onInput'> & { value: string | number; onValue: (v: string) => void }) {
  const [own, rest] = splitProps(props, ['class', 'children', 'value', 'onValue']);
  let el!: HTMLSelectElement;
  // Варианты приходят после первой отрисовки — выбранное ставим и после них
  onMount(() => (el.value = String(own.value)));
  return (
    <select ref={el} class={cn(INPUT, 'appearance-none bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-9', own.class)} style={{ 'background-image': CHEVRON }} value={String(own.value)} onChange={(e) => own.onValue(e.currentTarget.value)} {...rest}>
      {own.children}
    </select>
  );
}

/** Выбор одного из нескольких — кнопками в ряд */
export function Segmented<T extends string | number>(props: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: JSX.Element; disabled?: boolean }>; class?: string; /** Много вкладок: не сжимать, а листать вбок */ scroll?: boolean }) {
  return (
    <div class={cn('flex gap-1 rounded-[12px] border border-border bg-surface-2 p-1', props.scroll && 'overflow-x-auto', props.class)} role="tablist">
      <For each={props.options}>
        {(o) => (
          <button
            type="button"
            role="tab"
            aria-selected={o.value === props.value}
            disabled={o.disabled}
            onClick={() => props.onChange(o.value)}
            class={cn('h-9 [@media(pointer:coarse)]:h-10 rounded-[8px] text-[13px] font-semibold whitespace-nowrap transition disabled:opacity-40', props.scroll ? 'shrink-0 grow px-3.5' : 'min-w-0 flex-1 px-2', o.value === props.value ? 'bg-accent text-white' : 'text-muted hover:text-foreground')}
          >
            {o.label}
          </button>
        )}
      </For>
    </div>
  );
}

/** Быстрый выбор значения */
export function Chip(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  const [own, rest] = splitProps(props, ['active', 'children', 'class']);
  return (
    <button type="button" class={cn('h-10 rounded-[10px] border px-3 text-sm font-semibold transition', own.active ? 'border-accent bg-accent-soft text-accent' : 'border-border bg-surface-2 text-foreground hover:bg-surface-3', own.class)} {...rest}>
      {own.children}
    </button>
  );
}

/* ---------- Блоки ---------- */

export function Card(props: ParentProps<{ title?: JSX.Element; action?: JSX.Element; class?: string }>) {
  return (
    <section class={cn('rounded-[14px] border border-border bg-surface', props.class)}>
      <Show when={props.title || props.action}>
        <header class="flex min-h-13 items-center justify-between gap-3 border-b border-border px-4 py-2">
          <h2 class="text-[15px] font-bold">{props.title}</h2>
          {props.action}
        </header>
      </Show>
      {props.children}
    </section>
  );
}

/** Строка «название — значение» */
export function Line(props: { label: JSX.Element; value: JSX.Element; tone?: 'in' | 'out' | 'warn' | 'muted'; strong?: boolean }) {
  return (
    <div class="flex items-baseline justify-between gap-4 py-1.5">
      <span class={cn('text-sm', props.strong ? 'font-semibold text-foreground' : 'text-muted')}>{props.label}</span>
      <span class={cn('num text-right', props.strong ? 'text-base font-bold' : 'text-sm font-medium', props.tone === 'in' && 'text-in', props.tone === 'out' && 'text-out', props.tone === 'warn' && 'text-warn', props.tone === 'muted' && 'text-muted')}>{props.value}</span>
    </div>
  );
}

export function Note(props: ParentProps<{ tone?: 'muted' | 'warn' | 'out' | 'in' }>) {
  const tone = () => props.tone ?? 'muted';
  return (
    <div
      class={cn(
        'rounded-[10px] border px-3 py-2.5 text-[13px] leading-snug',
        tone() === 'muted' && 'border-border bg-surface-2 text-muted',
        tone() === 'warn' && 'border-warn/30 bg-warn-soft text-warn',
        tone() === 'out' && 'border-out/30 bg-out-soft text-out',
        tone() === 'in' && 'border-in/30 bg-in-soft text-in',
      )}
    >
      {props.children}
    </div>
  );
}

export function Empty(props: { title: string; text?: string; action?: JSX.Element }) {
  return (
    <div class="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <div class="text-base font-bold">{props.title}</div>
      <Show when={props.text}>
        <div class="max-w-md text-sm text-muted">{props.text}</div>
      </Show>
      <Show when={props.action}>
        <div class="mt-3">{props.action}</div>
      </Show>
    </div>
  );
}

/** Esc закрывает окно, пока оно открыто */
function onEscape(fn: () => void) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') fn();
  };
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));
}

/* ---------- Панель: справа на компьютере, снизу на телефоне ---------- */

export function Panel(props: ParentProps<{ title: JSX.Element; subtitle?: JSX.Element; onClose: () => void; footer?: JSX.Element; wide?: boolean }>) {
  onEscape(() => props.onClose());
  return (
    <div class="fixed inset-0 z-40 flex items-end justify-end sm:items-stretch" role="dialog" aria-modal="true">
      <div class="animate-fade absolute inset-0 bg-black/60" onClick={() => props.onClose()} />
      <div
        class={cn(
          'relative flex max-h-[92dvh] w-full flex-col rounded-t-[18px] border border-border bg-surface shadow-[0_10px_40px_rgba(0,0,0,0.45)] max-sm:animate-sheet-up sm:max-h-none sm:rounded-none sm:border-y-0 sm:border-r-0 sm:animate-panel-in',
          props.wide ? 'sm:w-[560px]' : 'sm:w-[440px]',
        )}
      >
        <header class="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div class="min-w-0">
            <div class="truncate text-lg leading-tight font-extrabold">{props.title}</div>
            <Show when={props.subtitle}>
              <div class="mt-0.5 text-[13px] text-muted">{props.subtitle}</div>
            </Show>
          </div>
          <button type="button" onClick={() => props.onClose()} aria-label="Закрыть" class="-mt-1 -mr-2 grid size-10 shrink-0 place-items-center rounded-[10px] text-muted hover:bg-surface-2 hover:text-foreground">
            <svg viewBox="0 0 20 20" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </header>
        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">{props.children}</div>
        <Show when={props.footer}>
          <footer class="border-t border-border px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{props.footer}</footer>
        </Show>
      </div>
    </div>
  );
}

/* ---------- Короткие сообщения сверху ---------- */

interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
}

interface ToastApi {
  ok: (text: string) => void;
  error: (err: unknown) => void;
}

const ToastCtx = createContext<ToastApi>({ ok: () => {}, error: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider(props: ParentProps) {
  const [items, setItems] = createSignal<Toast[]>([]);
  let seq = 0;
  const push = (text: string, tone: Toast['tone']) => {
    const id = ++seq;
    setItems((cur) => [...cur.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((cur) => cur.filter((t) => t.id !== id)), tone === 'error' ? 6000 : 3000);
  };
  const value: ToastApi = { ok: (text) => push(text, 'ok'), error: (err) => push(errorText(err), 'error') };

  return (
    <ToastCtx.Provider value={value}>
      {props.children}
      <div class="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-3" aria-live="polite">
        <For each={items()}>
          {(t) => (
            <div class={cn('animate-toast pointer-events-auto max-w-md rounded-[12px] border px-4 py-3 text-sm font-semibold shadow-[0_10px_40px_rgba(0,0,0,0.45)]', t.tone === 'ok' ? 'border-in/40 bg-[#12251a] text-in' : 'border-out/40 bg-[#2a1517] text-out')}>
              {t.text}
            </div>
          )}
        </For>
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Подтверждение опасного действия ---------- */

export function Confirm(props: { title: string; text?: JSX.Element; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  onEscape(() => props.onCancel());
  return (
    <div class="fixed inset-0 z-50 grid place-items-center p-4" role="alertdialog" aria-modal="true">
      <div class="animate-fade absolute inset-0 bg-black/60" onClick={() => props.onCancel()} />
      <div class="animate-toast relative w-full max-w-sm rounded-[16px] border border-border bg-surface p-5 shadow-[0_10px_40px_rgba(0,0,0,0.45)]">
        <div class="text-lg font-extrabold">{props.title}</div>
        <Show when={props.text}>
          <div class="mt-2 text-sm text-muted">{props.text}</div>
        </Show>
        <div class="mt-5 flex gap-2">
          <Button class="flex-1" onClick={() => props.onCancel()}>
            Отмена
          </Button>
          <Button class="flex-1" variant={props.danger ? 'danger' : 'primary'} busy={props.busy} onClick={() => props.onConfirm()}>
            {props.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Запуск действия с блокировкой кнопки и сообщением об ошибке */
export function useAction(): { busy: () => boolean; run: (fn: () => Promise<void>) => Promise<void> } {
  const toast = useToast();
  const [busy, setBusy] = createSignal(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
