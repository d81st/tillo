import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { errorText } from './api';
import { moneyInput } from './format';

/** Общие детали экрана кассы: кнопки, поля, боковая панель, сообщения */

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

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  busy?: boolean;
}

export function Button({ variant = 'secondary', size = 'md', busy, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-[10px] font-semibold transition disabled:opacity-50',
        size === 'sm' && 'h-9 px-3 text-[13px] [@media(pointer:coarse)]:h-10',
        size === 'md' && 'h-11 px-4 text-sm',
        size === 'lg' && 'h-13 px-5 text-base',
        VARIANT[variant],
        className,
      )}
      {...rest}
    >
      {busy && <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

/* ---------- Поля ---------- */

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-muted">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-[13px] text-out">{error}</span> : hint ? <span className="mt-1 block text-[13px] text-faint">{hint}</span> : null}
    </label>
  );
}

const INPUT = 'h-11 w-full rounded-[10px] border border-border bg-surface-2 px-3 text-[15px] outline-none transition placeholder:text-faint focus:border-accent';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(INPUT, className)} {...rest} />;
}

/** Сумма: только цифры, тысячи через пробел */
export function MoneyInput({ value, onChange, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative">
      <input inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(moneyInput(e.target.value))} className={cn(INPUT, 'num pr-14', className)} {...rest} />
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] text-faint">сум</span>
    </div>
  );
}

/** Время суток, всегда 24 часа: «2300» само становится «23:00» (браузерное поле в части систем показывает AM/PM) */
export function TimeInput({ value, onChange, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onChange: (v: string) => void }) {
  const format = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 4);
    return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
  };
  return <input inputMode="numeric" autoComplete="off" placeholder="00:00" maxLength={5} value={value} onChange={(e) => onChange(format(e.target.value))} className={cn(INPUT, 'num', className)} {...rest} />;
}

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(INPUT, 'appearance-none bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-9', className)} style={{ backgroundImage: CHEVRON }} {...rest}>
      {children}
    </select>
  );
}
const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%238b93a5' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E")`;

/** Выбор одного из нескольких — кнопками в ряд */
export function Segmented<T extends string | number>({ value, onChange, options, className, scroll }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode; disabled?: boolean }>; className?: string; /** Много вкладок: не сжимать, а листать вбок */ scroll?: boolean }) {
  return (
    <div className={cn('flex gap-1 rounded-[12px] border border-border bg-surface-2 p-1', scroll && 'overflow-x-auto', className)} role="tablist">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn('h-9 [@media(pointer:coarse)]:h-10 rounded-[8px] text-[13px] font-semibold whitespace-nowrap transition disabled:opacity-40', scroll ? 'shrink-0 grow px-3.5' : 'min-w-0 flex-1 px-2', o.value === value ? 'bg-accent text-white' : 'text-muted hover:text-foreground')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Быстрый выбор значения */
export function Chip({ active, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      className={cn('h-10 rounded-[10px] border px-3 text-sm font-semibold transition', active ? 'border-accent bg-accent-soft text-accent' : 'border-border bg-surface-2 text-foreground hover:bg-surface-3')}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ---------- Блоки ---------- */

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-[14px] border border-border bg-surface', className)}>
      {(title || action) && (
        <header className="flex min-h-13 items-center justify-between gap-3 border-b border-border px-4 py-2">
          <h2 className="text-[15px] font-bold">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** Строка «название — значение» */
export function Line({ label, value, tone, strong }: { label: ReactNode; value: ReactNode; tone?: 'in' | 'out' | 'warn' | 'muted'; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className={cn('text-sm', strong ? 'font-semibold text-foreground' : 'text-muted')}>{label}</span>
      <span className={cn('num text-right', strong ? 'text-base font-bold' : 'text-sm font-medium', tone === 'in' && 'text-in', tone === 'out' && 'text-out', tone === 'warn' && 'text-warn', tone === 'muted' && 'text-muted')}>{value}</span>
    </div>
  );
}

export function Note({ tone = 'muted', children }: { tone?: 'muted' | 'warn' | 'out' | 'in'; children: ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-[10px] border px-3 py-2.5 text-[13px] leading-snug',
        tone === 'muted' && 'border-border bg-surface-2 text-muted',
        tone === 'warn' && 'border-warn/30 bg-warn-soft text-warn',
        tone === 'out' && 'border-out/30 bg-out-soft text-out',
        tone === 'in' && 'border-in/30 bg-in-soft text-in',
      )}
    >
      {children}
    </div>
  );
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <div className="text-base font-bold">{title}</div>
      {text && <div className="max-w-md text-sm text-muted">{text}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/* ---------- Панель: справа на компьютере, снизу на телефоне ---------- */

export function Panel({ title, subtitle, onClose, children, footer, wide }: { title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-end sm:items-stretch" role="dialog" aria-modal="true">
      <div className="animate-fade absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        className={cn(
          'relative flex max-h-[92dvh] w-full flex-col rounded-t-[18px] border border-border bg-surface shadow-[0_10px_40px_rgba(0,0,0,0.45)] max-sm:animate-sheet-up sm:max-h-none sm:rounded-none sm:border-y-0 sm:border-r-0 sm:animate-panel-in',
          wide ? 'sm:w-[560px]' : 'sm:w-[440px]',
        )}
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="truncate text-lg leading-tight font-extrabold">{title}</div>
            {subtitle && <div className="mt-0.5 text-[13px] text-muted">{subtitle}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="Закрыть" className="-mt-1 -mr-2 grid size-10 shrink-0 place-items-center rounded-[10px] text-muted hover:bg-surface-2 hover:text-foreground">
            <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="border-t border-border px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</footer>}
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

const ToastCtx = createContext<{ ok: (text: string) => void; error: (err: unknown) => void }>({ ok: () => {}, error: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, tone: Toast['tone']) => {
    const id = ++seq.current;
    setItems((cur) => [...cur.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((cur) => cur.filter((t) => t.id !== id)), tone === 'error' ? 6000 : 3000);
  }, []);
  const value = useRef({ ok: (text: string) => push(text, 'ok'), error: (err: unknown) => push(errorText(err), 'error') }).current;

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-3" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cn('animate-toast pointer-events-auto max-w-md rounded-[12px] border px-4 py-3 text-sm font-semibold shadow-[0_10px_40px_rgba(0,0,0,0.45)]', t.tone === 'ok' ? 'border-in/40 bg-[#12251a] text-in' : 'border-out/40 bg-[#2a1517] text-out')}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Подтверждение опасного действия ---------- */

export function Confirm({ title, text, confirmLabel, danger, busy, onConfirm, onCancel }: { title: string; text?: ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4" role="alertdialog" aria-modal="true">
      <div className="animate-fade absolute inset-0 bg-black/60" onClick={onCancel} />
      <div className="animate-toast relative w-full max-w-sm rounded-[16px] border border-border bg-surface p-5 shadow-[0_10px_40px_rgba(0,0,0,0.45)]">
        <div className="text-lg font-extrabold">{title}</div>
        {text && <div className="mt-2 text-sm text-muted">{text}</div>}
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={onCancel}>
            Отмена
          </Button>
          <Button className="flex-1" variant={danger ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Запуск действия с блокировкой кнопки и сообщением об ошибке */
export function useAction(): { busy: boolean; run: (fn: () => Promise<void>) => Promise<void> } {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (fn: () => Promise<void>) => {
      setBusy(true);
      try {
        await fn();
      } catch (err) {
        toast.error(err);
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { busy, run };
}
