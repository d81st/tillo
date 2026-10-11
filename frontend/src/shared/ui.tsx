import { createContext, isValidElement, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, errorMessage } from './api';
import { formatAgo, formatDuration, formatNumber, parseMoney } from './format';
import { Icon, type IconName } from './icons';

/* ============================== Toast ============================== */

interface ToastItem {
  id: number;
  text: string;
  tone: 'success' | 'error' | 'info';
}
interface ToastApi {
  success: (text: string) => void;
  error: (text: string) => void;
  info: (text: string) => void;
}
const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, tone: ToastItem['tone']) => {
    const id = ++seq.current;
    setItems((xs) => [...xs.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), tone === 'error' ? 5000 : 2800);
  }, []);
  const api = useRef<ToastApi>({
    success: (t) => push(t, 'success'),
    error: (t) => push(t, 'error'),
    info: (t) => push(t, 'info'),
  }).current;
  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div className="toasts" role="status" aria-live="polite">
          {items.map((t) => (
            <div key={t.id} className={`toast toast-${t.tone}`}>
              <Icon name={t.tone === 'error' ? 'alert' : t.tone === 'success' ? 'check' : 'inbox'} size={20} />
              <span>{t.text}</span>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

/** Выполнить действие: блокировка кнопки на время запроса, тост при успехе, ошибка — тостом */
export function useAction() {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, opts: { success?: string; onError?: (e: unknown) => boolean | void } = {}): Promise<T | undefined> => {
      if (busy.current) return undefined; // защита от двойного тапа
      busy.current = true;
      setPending(true);
      try {
        const r = await fn();
        if (opts.success) toast.success(opts.success);
        return r;
      } catch (err) {
        if (!opts.onError || !opts.onError(err)) toast.error(errorMessage(err));
        return undefined;
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [toast],
  );
  return { run, pending };
}

/** Ошибка формы: поле из ответа сервера показывается под полем, прочее — тостом */
/** Правило проверки поля: [имя поля, текст ошибки или false/пусто, если всё верно] */
export type FieldRule = readonly [field: string, error: string | false | null | undefined | 0];

/**
 * Ошибки формы: свои проверки (rules) + ошибки сервера по полю.
 * Свои проверки показываются после первой попытки отправить — и дальше живо, по мере исправления.
 * Перед отправкой: `if (!form.valid()) return;` — отметит неверные поля и прокрутит к первому.
 */
export function useFormError(rules: readonly FieldRule[] = []) {
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const [attempted, setAttempted] = useState(false);
  const clientErrors: Record<string, string> = {};
  for (const [f, e] of rules) if (e && !clientErrors[f]) clientErrors[f] = e;
  const hasErrors = Object.keys(clientErrors).length > 0;

  const handle = useCallback((e: unknown): boolean => {
    if (e instanceof ApiError && e.field) {
      setErr({ field: e.field, message: e.message });
      return true;
    }
    setErr(null);
    return false;
  }, []);
  const of = (...fields: string[]): string | undefined => {
    if (attempted) for (const f of fields) if (clientErrors[f]) return clientErrors[f];
    return err && err.field && fields.includes(err.field) ? err.message : undefined;
  };
  const valid = (): boolean => {
    setAttempted(true);
    setErr(null);
    if (hasErrors) {
      // Показать первое неверное поле (в шторке оно может быть ниже экрана)
      setTimeout(() => document.querySelector('.field-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
    }
    return !hasErrors;
  };
  /** После успешной отправки и очистки полей — не показывать «заполните поле» */
  const reset = () => {
    setAttempted(false);
    setErr(null);
  };
  return { error: err, setError: setErr, handle, of, valid, hasErrors, reset, clear: () => setErr(null) };
}

/* ============================== Button ============================== */

type Tone = 'primary' | 'success' | 'danger' | 'warning' | 'secondary' | 'ghost';

export function Button({
  tone = 'secondary',
  loading,
  icon,
  block,
  size,
  children,
  className,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: Tone;
  loading?: boolean;
  icon?: IconName;
  block?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <button
      type="button"
      className={`btn btn-${tone} ${block ? 'btn-block' : ''} ${size ? `btn-${size}` : ''} ${className ?? ''}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 20} /> : null}
      {children !== undefined && children !== null && children !== false && <span className="btn-label">{children}</span>}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  className,
  size = 20,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: 16 | 20 | 24 }) {
  return (
    <button type="button" className={`icon-btn ${className ?? ''}`} aria-label={label} title={label} {...rest}>
      <Icon name={icon} size={size} />
    </button>
  );
}

/* ============================== Sheet ============================== */

let openSheets = 0;

export interface SheetProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Пока идёт отправка — закрыть нельзя */
  locked?: boolean;
  /** Кнопки в шапке перед крестиком (например, «ⓘ Подробнее») */
  actions?: ReactNode;
}

/**
 * Единый диалог проекта: bottom-sheet на телефоне, центрированное окно на широком экране.
 * Закрытие: крестик, тап по фону, свайп вниз, Esc. Тело скроллится и всегда открывается с начала.
 */
export function Sheet({ title, onClose, children, footer, wide, locked, actions }: SheetProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, []);

  useEffect(() => {
    openSheets += 1;
    document.body.classList.add('sheet-open');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !lockedRef.current) closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      openSheets -= 1;
      if (openSheets <= 0) document.body.classList.remove('sheet-open');
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const onTouchStart = (e: React.TouchEvent) => {
    drag.current = { y: e.touches[0].clientY, dy: 0 };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!drag.current || !panelRef.current) return;
    const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
    drag.current.dy = dy;
    panelRef.current.style.transform = `translateY(${dy}px)`;
  };
  const onTouchEnd = () => {
    if (!drag.current || !panelRef.current) return;
    const { dy } = drag.current;
    panelRef.current.style.transform = '';
    drag.current = null;
    if (dy > 90 && !lockedRef.current) closeRef.current();
  };

  return createPortal(
    <div
      className="sheet-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !locked) onClose();
      }}
    >
      <div className={`sheet ${wide ? 'sheet-wide' : ''}`} ref={panelRef} role="dialog" aria-modal="true">
        <div className="sheet-head" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
          <div className="sheet-grip" aria-hidden />
          <h2 className="sheet-title">{title}</h2>
          {actions}
          <IconButton icon="close" label="Закрыть" onClick={onClose} disabled={locked} />
        </div>
        <div className="sheet-body" ref={bodyRef}>
          {children}
        </div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Стандартный футер: слева «Отмена», справа основное действие */
export function SheetActions({
  onCancel,
  cancelText = 'Отмена',
  primaryText,
  onPrimary,
  tone = 'primary',
  loading,
  disabled,
  primaryIcon,
  extra,
}: {
  onCancel: () => void;
  cancelText?: string;
  primaryText?: ReactNode;
  onPrimary?: () => void;
  tone?: Tone;
  loading?: boolean;
  disabled?: boolean;
  primaryIcon?: IconName;
  extra?: ReactNode;
}) {
  return (
    <div className="sheet-actions">
      <Button tone="secondary" onClick={onCancel} disabled={loading}>
        {cancelText}
      </Button>
      {extra}
      {primaryText && (
        <Button tone={tone} onClick={onPrimary} loading={loading} disabled={disabled} icon={primaryIcon}>
          {primaryText}
        </Button>
      )}
    </div>
  );
}

/* ============================== Confirm ============================== */

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmText?: string;
  danger?: boolean;
  /** Требовать причину (вернётся строкой) */
  reason?: { label: string; placeholder?: string; required?: boolean };
}
type ConfirmFn = (o: ConfirmOptions) => Promise<{ ok: boolean; reason: string }>;
const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: { ok: boolean; reason: string }) => void }) | null>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const confirm = useCallback<ConfirmFn>(
    (o) =>
      new Promise((resolve) => {
        setReason('');
        setTried(false);
        setState({ ...o, resolve });
      }),
    [],
  );
  const finish = (ok: boolean) => {
    state?.resolve({ ok, reason: reason.trim() });
    setState(null);
  };
  // Причина — как на сервере: не короче 3 символов
  const reasonMissing = !!state?.reason?.required && reason.trim().length < 3;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && (
        <Sheet
          title={state.title}
          onClose={() => finish(false)}
          footer={
            <SheetActions
              onCancel={() => finish(false)}
              primaryText={state.confirmText ?? 'Подтвердить'}
              tone={state.danger ? 'danger' : 'primary'}
              onPrimary={() => (reasonMissing ? setTried(true) : finish(true))}
            />
          }
        >
          {state.message && <div className="confirm-text">{state.message}</div>}
          {state.reason && (
            <Field label={state.reason.label} error={tried && reasonMissing ? 'Укажите причину — минимум 3 символа' : undefined}>
              <input
                type="text"
                value={reason}
                placeholder={state.reason.placeholder}
                onChange={(e) => setReason(e.target.value)}
                maxLength={200}
              />
            </Field>
          )}
        </Sheet>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider');
  return ctx;
}

/* ============================== Состояния ============================== */

export function Skeleton({ lines = 3, card }: { lines?: number; card?: boolean }) {
  return (
    <div className={card ? 'card skeleton-card' : 'skeleton-wrap'} aria-busy="true" aria-label="Загрузка">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton" style={{ width: `${90 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

export function SkeletonGrid({ count = 4, className = 'grid-2' }: { count?: number; className?: string }) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} card lines={3} />
      ))}
    </div>
  );
}

export function EmptyState({ icon = 'inbox', title, text, action }: { icon?: IconName; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={32} />
      </div>
      <div className="empty-title">{title}</div>
      {text && <div className="empty-text">{text}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-state">
      <Icon name="alert" size={24} />
      <div className="error-state-text">{message}</div>
      {onRetry && (
        <Button tone="secondary" size="sm" icon="refresh" onClick={onRetry}>
          Повторить
        </Button>
      )}
    </div>
  );
}

/* ============================== Формы ============================== */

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
  // <label> только вокруг одиночного поля ввода: иначе тап по подписи «нажимает» первую кнопку внутри
  const labelable =
    isValidElement(children) &&
    (children.type === 'input' || children.type === 'select' || children.type === 'textarea' || children.type === MoneyInput);
  const Tag = labelable ? 'label' : 'div';
  return (
    <Tag className={`field ${error ? 'field-error' : ''} ${className ?? ''}`} role={labelable ? undefined : 'group'}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {error ? <span className="field-msg">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </Tag>
  );
}

/** Ввод суммы с разделителями разрядов: «150 000» */
/* ============================== Степперы ============================== */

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
    <div className={`stepper ${disabled ? 'is-disabled' : ''}`}>
      <button type="button" className="stepper-btn" aria-label="Меньше" disabled={disabled || (ok && n <= min)} onClick={() => set(stepTo(base, step, -1))}>
        <Icon name="minus" size={20} />
      </button>
      <div className="stepper-value">
        <input
          type="text"
          inputMode="numeric"
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(e.target.value.replace(min < 0 ? /[^\d-]/g : /\D/g, '').slice(0, 9))}
        />
        {suffix && <span className="stepper-suffix">{suffix}</span>}
      </div>
      <button type="button" className="stepper-btn" aria-label="Больше" disabled={disabled || (ok && n >= max)} onClick={() => set(stepTo(base, step, 1))}>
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
    <div className={`stepper ${disabled ? 'is-disabled' : ''}`}>
      <button type="button" className="stepper-btn" aria-label={`Меньше на ${step} мин`} disabled={disabled || v <= min} onClick={() => set(value === null ? min : stepTo(v, step, -1))}>
        <Icon name="minus" size={20} />
      </button>
      <div className="stepper-value stepper-duration" aria-live="polite">
        {value === null ? '—' : formatDuration(value)}
      </div>
      <button type="button" className="stepper-btn" aria-label={`Больше на ${step} мин`} disabled={disabled || v >= max} onClick={() => set(value === null ? min : stepTo(v, step, 1))}>
        <Icon name="plus" size={20} />
      </button>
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
    <div className="money-input">
      <input
        id={id}
        type="text"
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
      <span className="money-suffix">сум</span>
    </div>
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
    <label className={`switch-row ${disabled ? 'is-disabled' : ''}`}>
      <span className="switch-text">
        <span className="switch-label">{label}</span>
        {description && <span className="switch-desc">{description}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-track" aria-hidden>
        <span className="switch-thumb" />
      </span>
    </label>
  );
}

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
    <div className={`segmented ${block ? 'segmented-block' : ''}`} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          className={`seg ${value === o.value ? 'is-active' : ''}`}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.count !== undefined && <span className="seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Chips<T extends string | number>({
  options,
  value,
  onChange,
  scroll,
}: {
  options: Array<{ value: T; label: ReactNode; tone?: 'danger' | 'warning' }>;
  value: T | null;
  onChange: (v: T) => void;
  /** Фильтры вверху страницы: на телефоне — одной строкой с прокруткой, а не «лесенкой» в три ряда */
  scroll?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scroll) return;
    const active = ref.current?.querySelector<HTMLElement>('.chip.is-active');
    const box = ref.current;
    if (!active || !box || box.scrollWidth <= box.clientWidth) return;
    // Прокручиваем, только если выбранный фильтр не виден целиком
    const left = active.offsetLeft - box.offsetLeft;
    if (left < box.scrollLeft || left + active.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollTo({ left: left - 12, behavior: 'smooth' });
  }, [scroll, value]);
  return (
    <div ref={ref} className={`chips ${scroll ? 'chips-scroll' : ''}`}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={`chip ${value === o.value ? 'is-active' : ''} ${o.tone ? `chip-${o.tone}` : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ============================== Меню «⋯» ============================== */

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export function Menu({ items, label = 'Ещё' }: { items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const visible = items.filter(Boolean);
  if (!visible.length) return null;
  return (
    <>
      <IconButton icon="more" label={label} onClick={(e) => {
        e.stopPropagation();
        setOpen(true);
      }} />
      {open && (
        <Sheet title={label} onClose={() => setOpen(false)}>
          <div className="menu-list">
            {visible.map((it) => (
              <button
                key={it.label}
                type="button"
                className={`menu-item ${it.danger ? 'is-danger' : ''}`}
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false);
                  it.onClick();
                }}
              >
                {it.icon && <Icon name={it.icon} size={20} />}
                <span>{it.label}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

/* ============================== Разное ============================== */

export function Badge({ tone = 'neutral', children, icon }: { tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info' | 'accent'; children: ReactNode; icon?: IconName }) {
  return (
    <span className={`badge badge-${tone}`}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </span>
  );
}

/** Строка «обновлено N сек назад» + кнопка обновления + действия раздела */
export function Toolbar({
  updatedAt,
  onRefresh,
  loading,
  children,
}: {
  updatedAt: number | null;
  onRefresh: () => void;
  loading?: boolean;
  children?: ReactNode;
}) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, []);
  const [spinning, setSpinning] = useState(false);
  return (
    <div className="toolbar">
      <button
        type="button"
        className={`refresh ${spinning || loading ? 'is-spinning' : ''}`}
        onClick={async () => {
          setSpinning(true);
          try {
            await onRefresh();
          } finally {
            setSpinning(false);
          }
        }}
        aria-label="Обновить"
      >
        <Icon name="refresh" size={16} />
        <span>{updatedAt ? `обновлено ${formatAgo(Date.now() - updatedAt)}` : 'загрузка…'}</span>
      </button>
      <div className="toolbar-actions">{children}</div>
    </div>
  );
}

export function Money({ value, tone, signed }: { value: number; tone?: 'in' | 'out' | 'debt' | 'card' | 'auto'; signed?: boolean }) {
  const t = tone === 'auto' ? (value > 0 ? 'in' : value < 0 ? 'out' : undefined) : tone;
  const abs = formatNumber(Math.abs(Math.round(value)));
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : value < 0 ? '−' : '';
  return <span className={`money ${t ? `money-${t}` : ''}`}>{`${sign}${abs} сум`}</span>;
}

export { errorMessage };
