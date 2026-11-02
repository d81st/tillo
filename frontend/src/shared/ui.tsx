import { cloneElement, createContext, forwardRef, isValidElement, useId, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { toast as sonner } from 'sonner';
import { Button as UiButton, type ButtonProps as UiButtonProps } from '@/components/ui/button';
import { Badge as UiBadge } from '@/components/ui/badge';
import { Switch as UiSwitch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Toaster } from '@/components/ui/sonner';
import { ApiError, errorMessage } from './api';
import { useMediaQuery } from './hooks';
import { formatAgo, formatDuration, formatNumber, parseMoney } from './format';
import { Icon, type IconName } from './icons';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton as SkeletonBar } from '@/components/ui/skeleton';
import { Card } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Field as FieldRoot, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

/* ============================== Toast ============================== */

interface ToastApi {
  success: (text: string) => void;
  error: (text: string) => void;
  info: (text: string) => void;
  /** Успех с кнопкой действия в самом уведомлении (например, «Отменить» после случайного нажатия) */
  action: (text: string, label: string, onClick: () => void) => void;
}
const ToastContext = createContext<ToastApi | null>(null);

/** Уведомления — Sonner (shadcn): на телефоне сверху, на компьютере справа внизу. Одинаковые ошибки не дублируются. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const desktop = useMediaQuery('(min-width: 1024px)');
  const api = useRef<ToastApi>({
    success: (t) => sonner.success(t, { duration: 2800 }),
    error: (t) => sonner.error(t, { id: `err:${t}`, duration: 5000 }),
    info: (t) => sonner.info(t, { duration: 2800 }),
    action: (t, label, onClick) => sonner.success(t, { duration: 7000, action: { label, onClick } }),
  }).current;
  return (
    <ToastContext.Provider value={api}>
      {children}
      <Toaster position={desktop ? 'bottom-right' : 'top-center'} offset={24} mobileOffset={{ top: 'calc(env(safe-area-inset-top, 0px) + 10px)', left: 12, right: 12 }} />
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
      setTimeout(() => document.querySelector('[data-field-error]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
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
const TONE_VARIANT: Record<Tone, UiButtonProps['variant']> = {
  primary: 'primary',
  success: 'success',
  danger: 'destructive',
  warning: 'warning',
  secondary: 'secondary',
  ghost: 'ghost',
};

/** Кнопка проекта поверх shadcn Button: тон, значок слева, загрузка (крутилка и блокировка) */
export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    tone?: Tone;
    loading?: boolean;
    icon?: IconName;
    block?: boolean;
    size?: 'sm' | 'md' | 'lg';
  }
>(({ tone = 'secondary', loading, icon, block, size, children, disabled, ...rest }, ref) => (
  <UiButton
    ref={ref}
    variant={TONE_VARIANT[tone]}
    size={size === 'sm' || size === 'lg' ? size : 'default'}
    block={!!block}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    {...rest}
  >
    {loading ? <span className={spinner} aria-hidden /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 20} /> : null}
    {children !== undefined && children !== null && children !== false && <span className="overflow-hidden text-ellipsis">{children}</span>}
  </UiButton>
));
Button.displayName = 'Button';

/** Круглая крутилка загрузки цветом текста */
export const spinner = 'size-[18px] animate-spinner rounded-full border-2 border-current border-r-transparent';
/** Квадратная кнопка-значок: крестик, меню «⋯», показать пароль */
export const iconBtn =
  'grid size-[var(--tap)] shrink-0 place-items-center rounded-md text-muted-foreground active:bg-surface-2 active:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: 16 | 20 | 24 }>(
  ({ icon, label, className, size = 20, ...rest }, ref) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <button ref={ref} type="button" data-slot="icon-button" className={cn(iconBtn, className)} aria-label={label} {...rest}>
          <Icon name={icon} size={size} />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  ),
);
IconButton.displayName = 'IconButton';

/* ============================== Sheet ============================== */

/** Кнопки внизу окна: «Отмена» по размеру текста, главная забирает остальное — сумма на ней не переносится */
export const sheetActions =
  'flex gap-2.5 [&_[data-slot=button]]:min-w-24 [&_[data-slot=button]]:flex-[0_1_auto] [&_[data-slot=button]]:text-center [&_[data-slot=button]]:leading-[1.2] [&_[data-slot=button]]:whitespace-normal [&_[data-slot=button]:last-child]:flex-[1_1_auto]';
/** Корзина бара: плавающая кнопка над нижними вкладками (на компьютере — у правого края рабочей области); «Корзина · N шт» слева, сумма справа */
export const cartBar =
  'fixed inset-x-3 bottom-[calc(var(--tabbar-h)+var(--safe-b)+10px)] z-25 mx-auto max-w-[700px] print:hidden! lg:right-7 lg:bottom-[calc(16px+var(--safe-b))] lg:left-[calc(var(--side-w)+28px)] [&_[data-slot=button]]:min-h-[54px] [&_[data-slot=button]]:w-full [&_[data-slot=button]]:shadow-[var(--shadow)] [&_[data-slot=button]>span]:flex [&_[data-slot=button]>span]:w-full [&_[data-slot=button]>span]:justify-between [&_[data-slot=button]>span]:gap-3';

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

/** Нажатие по уведомлению не должно закрывать открытое окно */
const fromToast = (e: { detail: { originalEvent: Event } }) => !!(e.detail.originalEvent.target as Element | null)?.closest?.('[data-sonner-toaster]');

/**
 * Единый диалог проекта на shadcn Dialog (Radix): шторка снизу на телефоне, окно по центру на планшете, панель справа на компьютере.
 * Закрытие: крестик, тап по фону, свайп вниз, Esc. Фокус держится внутри окна и возвращается на кнопку, которая его открыла.
 * Клавиатура телефона сама не выскакивает: при открытии фокус встаёт на окно, а не на первое поле.
 */
export function Sheet({ title, onClose, children, footer, wide, locked, actions }: SheetProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  // Окна открываются из кода, без кнопки-триггера Radix: запоминаем, где был фокус, и возвращаем его туда
  const [returnTo] = useState(() => document.activeElement as HTMLElement | null);

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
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

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !lockedRef.current) closeRef.current();
      }}
    >
      <DialogContent
        ref={panelRef}
        className={wide ? 'min-[720px]:max-w-[640px]' : undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          panelRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
        }}
        onPointerDownOutside={(e) => fromToast(e) && e.preventDefault()}
        onFocusOutside={(e) => fromToast(e) && e.preventDefault()}
      >
        <DialogHeader onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
          <DialogTitle>{title}</DialogTitle>
          {actions}
          <IconButton icon="close" label="Закрыть" onClick={onClose} disabled={locked} />
        </DialogHeader>
        <DialogBody ref={bodyRef}>{children}</DialogBody>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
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
    <div className={sheetActions}>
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
  reason?: { label: string; placeholder?: string; required?: boolean; initial?: string };
}
type ConfirmFn = (o: ConfirmOptions) => Promise<{ ok: boolean; reason: string }>;
const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: { ok: boolean; reason: string }) => void; returnTo: HTMLElement | null }) | null>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const confirm = useCallback<ConfirmFn>(
    (o) =>
      new Promise((resolve) => {
        setReason(o.reason?.initial ?? '');
        setTried(false);
        setState({ ...o, resolve, returnTo: document.activeElement as HTMLElement | null });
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
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) finish(false);
          }}
        >
          <AlertDialogContent
            {...(state.message ? {} : { 'aria-describedby': undefined })}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              if (state.returnTo?.isConnected) state.returnTo.focus({ preventScroll: true });
            }}
          >
            <DialogHeader>
              <AlertDialogTitle>{state.title}</AlertDialogTitle>
            </DialogHeader>
            <DialogBody>
              {state.message && (
                <AlertDialogDescription asChild>
                  <div className="text-muted-foreground">{state.message}</div>
                </AlertDialogDescription>
              )}
              {state.reason && (
                <Field label={state.reason.label} error={tried && reasonMissing ? 'Укажите причину — минимум 3 символа' : undefined}>
                  <Input type="text" value={reason} placeholder={state.reason.placeholder} onChange={(e) => setReason(e.target.value)} maxLength={200} />
                </Field>
              )}
            </DialogBody>
            <DialogFooter>
              <div className={sheetActions}>
                <AlertDialogCancel asChild>
                  <Button tone="secondary">Отмена</Button>
                </AlertDialogCancel>
                <Button tone={state.danger ? 'danger' : 'primary'} onClick={() => (reasonMissing ? setTried(true) : finish(true))}>
                  {state.confirmText ?? 'Подтвердить'}
                </Button>
              </div>
            </DialogFooter>
          </AlertDialogContent>
        </AlertDialog>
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

/**
 * Заглушка, пока данные грузятся: несколько полос shadcn Skeleton разной длины; card — внутри карточки.
 * data-loading — чтобы списки растягивали заглушку на всю ширину ([&>[data-loading]]:col-span-full)
 */
export function Skeleton({ lines = 3, card: inCard }: { lines?: number; card?: boolean }) {
  const bars = Array.from({ length: lines }, (_, i) => <SkeletonBar key={i} style={{ width: `${90 - ((i * 17) % 40)}%` }} />);
  return inCard ? (
    <Card data-loading="" className="flex min-h-24 flex-col gap-2.5" aria-busy="true" aria-label="Загрузка">
      {bars}
    </Card>
  ) : (
    <div data-loading="" className="flex flex-col gap-2.5 py-1" aria-busy="true" aria-label="Загрузка">
      {bars}
    </div>
  );
}

export function SkeletonGrid({ count = 4, className = 'grid grid-cols-2 gap-2.5' }: { count?: number; className?: string }) {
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
    <Empty>
      <EmptyMedia>
        <Icon name={icon} size={32} />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {text && <EmptyDescription>{text}</EmptyDescription>}
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

/** Ошибка загрузки — красная плашка shadcn Alert с кнопкой «Повторить» */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="danger" className="mb-3 flex-wrap items-center rounded-lg px-3.5 py-3 text-[16px] text-money-out [&_.icon]:mt-0 [&_[data-slot=button]_.icon]:text-current">
      <Icon name="alert" size={24} />
      <div className="min-w-40 flex-1 text-foreground">{message}</div>
      {onRetry && (
        <Button tone="secondary" size="sm" icon="refresh" onClick={onRetry}>
          Повторить
        </Button>
      )}
    </Alert>
  );
}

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

/* ============================== Степперы ============================== */

/** «−  значение  +»: в строке из двух полей (form-row) кнопки уже */
const stepperRoot = (disabled?: boolean) => cn('flex w-full items-stretch gap-2 in-[.form-row]:gap-1.5', disabled && 'opacity-55');
const stepperBtn =
  'grid min-h-[var(--tap)] w-[var(--tap)] shrink-0 place-items-center rounded-md bg-surface-3 text-foreground enabled:active:bg-[var(--accent-soft)] enabled:active:text-primary disabled:opacity-35 in-[.form-row]:w-10';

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
    <div className={stepperRoot(disabled)}>
      <button type="button" className={stepperBtn} aria-label="Меньше" disabled={disabled || (ok && n <= min)} onClick={() => set(stepTo(base, step, -1))}>
        <Icon name="minus" size={20} />
      </button>
      <InputGroup className="@container flex-1">
        <InputGroupInput
          type="text"
          className={cn('text-center text-[17px] font-bold tabular-nums', suffix && 'px-11 @max-[121px]:px-1.5')}
          inputMode="numeric"
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(e.target.value.replace(min < 0 ? /[^\d-]/g : /\D/g, '').slice(0, 9))}
        />
        {/* В узком поле (две колонки на телефоне) подпись есть в названии поля — прячем, число по центру */}
        {suffix && <InputGroupAddon className="pointer-events-none absolute right-3 @max-[121px]:hidden">{suffix}</InputGroupAddon>}
      </InputGroup>
      <button type="button" className={stepperBtn} aria-label="Больше" disabled={disabled || (ok && n >= max)} onClick={() => set(stepTo(base, step, 1))}>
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
    <div className={stepperRoot(disabled)}>
      <button type="button" className={stepperBtn} aria-label={`Меньше на ${step} мин`} disabled={disabled || v <= min} onClick={() => set(value === null ? min : stepTo(v, step, -1))}>
        <Icon name="minus" size={20} />
      </button>
      <InputGroup className="flex-1 justify-center text-[17px] font-bold tabular-nums" aria-live="polite">
        {value === null ? '—' : formatDuration(value)}
      </InputGroup>
      <button type="button" className={stepperBtn} aria-label={`Больше на ${step} мин`} disabled={disabled || v >= max} onClick={() => set(value === null ? min : stepTo(v, step, 1))}>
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

/* ============================== Меню «⋯» ============================== */

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * Меню «⋯» на shadcn DropdownMenu: выпадает рядом с кнопкой, работает со стрелками и Esc.
 * Пункт выполняется после закрытия меню — так окно, которое он откроет, получает фокус.
 */
export function Menu({ items, label = 'Ещё' }: { items: MenuItem[]; label?: string }) {
  // Действие ждёт, пока меню закроется и фокус вернётся на «⋯»: тогда окно, которое оно откроет,
  // после закрытия вернёт фокус на эту же кнопку
  const pending = useRef<(() => void) | null>(null);
  const visible = items.filter(Boolean);
  if (!visible.length) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton icon="more" label={label} onClick={(e) => e.stopPropagation()} />
      </DropdownMenuTrigger>
      {/* Клик внутри меню не должен «проваливаться» в строку или карточку под ним */}
      <DropdownMenuContent
        onClick={(e) => e.stopPropagation()}
        onCloseAutoFocus={() => {
          const run = pending.current;
          pending.current = null;
          if (run) setTimeout(run, 0);
        }}
      >
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {visible.map((it) => (
          <DropdownMenuItem
            key={it.label}
            variant={it.danger ? 'destructive' : 'default'}
            disabled={it.disabled}
            onSelect={() => {
              pending.current = it.onClick;
            }}
          >
            {it.icon && <Icon name={it.icon} size={20} />}
            <span>{it.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ============================== Разное ============================== */

export function Badge({
  tone = 'neutral',
  children,
  icon,
  className,
}: {
  tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info' | 'accent';
  children: ReactNode;
  icon?: IconName;
  className?: string;
}) {
  return (
    <UiBadge variant={tone} className={className}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </UiBadge>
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
    <div className="toolbar mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden!">
      <button
        type="button"
        className={cn('inline-flex min-h-9 items-center gap-1.5 px-1 text-[13px] text-muted-foreground', (spinning || loading) && '[&_.icon]:animate-refresh')}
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
      <div className="ml-auto flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/* ============================== Списки и строки ============================== */

/** Цвета денег: приход, расход, долг, безнал. При печати — чёрные */
export const moneyTone = {
  in: 'text-money-in print:text-black',
  out: 'text-money-out print:text-black',
  debt: 'text-money-debt print:text-black',
  card: 'text-money-card print:text-black',
} as const;

/** Строки чека или отчёта: подпись слева, сумма справа, тонкая линия между строками */
export const lineStack = 'flex flex-col';
const LINE = {
  base: 'group/line flex min-h-10 items-center gap-2.5 border-b border-border py-1.5 last:border-b-0',
  sub: 'min-h-8 pl-[18px] text-[14px]',
  total: 'mt-1 border-t border-b-0 border-t-border-strong',
  boxed: 'mt-1.5 rounded-md border-0 bg-surface-2 px-3 py-2',
};
type LineVariant = 'sub' | 'total' | 'boxed';
/** Строка: вложенная (sub), итоговая (total) или на плашке (boxed). Подпись и сумма читают вариант через data-variant */
export const lineRow = (variant?: LineVariant, className?: string) => ({
  'data-variant': variant,
  className: cn(LINE.base, variant && LINE[variant], className),
});
export const lineLabel =
  'flex min-w-0 flex-1 items-center gap-2 text-foreground [overflow-wrap:anywhere] [&_small]:text-[12px] [&_small]:text-muted-foreground group-data-[variant=sub]/line:text-muted-foreground group-data-[variant=total]/line:font-bold';
export const lineValue = 'font-semibold whitespace-nowrap tabular-nums group-data-[variant=total]/line:text-[18px]';

/** Список карточек; карточки въезжают по очереди */
export const cardList =
  'flex flex-col gap-2 [&>[data-slot=item]]:animate-card-in [&>[data-slot=item]:nth-child(2)]:[animation-delay:30ms] [&>[data-slot=item]:nth-child(3)]:[animation-delay:60ms] [&>[data-slot=item]:nth-child(4)]:[animation-delay:90ms] [&>[data-slot=item]:nth-child(n+5)]:[animation-delay:120ms] motion-reduce:[&>[data-slot=item]]:animate-none';
/** На компьютере — колонками не уже 330px и не больше трёх в ряд; должники в ряду одной высоты */
export const cardListCols =
  'lg:grid lg:grid-cols-[repeat(auto-fill,minmax(max(330px,calc((100%_-_20px)/3)),1fr))] lg:items-start lg:has-[>[data-variant=debtor]]:items-stretch lg:[&>[data-slot=empty]]:col-span-full lg:[&>[data-loading]]:col-span-full lg:[&>[data-variant=debtor]]:h-full';

const ITEM = {
  base: 'group/item flex min-w-0 items-start gap-3 rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] p-3 [transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:transition-none',
  button:
    'w-full text-left hover:border-border-strong hover:[transform:translateY(-1px)] dark:hover:shadow-[0_10px_24px_-16px_rgba(0,0,0,0.9)] in-data-[theme=light]:hover:shadow-[0_10px_22px_-16px_rgba(22,34,56,0.45)]',
  debtor: 'flex-col items-stretch gap-2 px-3 py-2.5',
};
/** Карточка в списке. button — вся карточка нажимается; debtor — компактная карточка должника */
export const cardItem = ({ button, debtor, className }: { button?: boolean; debtor?: boolean; className?: string } = {}) => ({
  'data-slot': 'item',
  'data-variant': debtor ? 'debtor' : undefined,
  className: cn(ITEM.base, button && ITEM.button, debtor && ITEM.debtor, className),
});
export const itemMain = 'min-w-0 flex-1';
export const itemTitle =
  'font-semibold [overflow-wrap:anywhere] group-data-[variant=debtor]/item:line-clamp-2 group-data-[variant=debtor]/item:leading-[1.25]';
export const itemSub = 'text-[13px] text-muted-foreground [overflow-wrap:anywhere] group-data-[variant=debtor]/item:whitespace-nowrap';
export const itemSide = 'flex flex-col items-end gap-1 text-right';
/** Три цифры в ряд: «брал · вернул · осталось» */
export const statGrid = 'grid grid-cols-3 gap-2';
export const miniStat =
  'flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-surface-2 px-2.5 py-2 [&>b]:text-[14px] [&>b]:[overflow-wrap:anywhere] [&>span]:text-[12px] [&>span]:text-muted-foreground';
/** На узком телефоне декоративный кружок уступает место имени и телефону */
export const hideNarrow = 'max-[401px]:hidden!';

/* ============================== Карточки и плитки ============================== */

/** Цифра-плитка: подпись, крупное значение табло и пояснение. Цвет значения — по тону плитки */
export const kpi = (tone?: 'in' | 'out' | 'card' | 'debt') =>
  cn(
    'flex min-h-24 min-w-0 flex-col gap-1 rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] px-4 pt-3.5 pb-3 text-left',
    '[transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:animate-none! motion-reduce:[transition:none]! print:break-inside-avoid print:border-[#ccc] max-[601px]:min-h-0 max-[601px]:p-3',
    tone && { in: '[--kpi-c:var(--in)]', out: '[--kpi-c:var(--out)]', card: '[--kpi-c:var(--card)]', debt: '[--kpi-c:var(--debt)]' }[tone],
  );
export const kpiLabel =
  'flex items-center gap-1.5 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase max-[601px]:block max-[601px]:max-w-full max-[601px]:truncate max-[601px]:text-[12.5px] max-[601px]:tracking-normal max-[601px]:normal-case max-[601px]:[&_.icon]:mr-1.5 max-[601px]:[&_.icon]:inline-block max-[601px]:[&_.icon]:align-[-3px]';
export const kpiValue =
  'font-mono text-[22px] leading-[1.15] font-bold tracking-[-0.01em] text-(--kpi-c) tabular-nums [word-break:break-word] max-[481px]:text-[18px] print:text-black!';
export const kpiSub = 'text-[12px] text-muted-foreground max-[601px]:line-clamp-2 max-[601px]:max-w-full max-[601px]:leading-[1.3]';
/** Список «название — значение» на <dl> */
export const kvGrid = 'grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[14px] [&_dd]:text-right [&_dd]:tabular-nums [&_dt]:text-muted-foreground';
/** Заголовок раздела: широкий Unbounded капсом, на телефоне — плотный Manrope; метка section-title — для раскладок */
export const sectionTitle =
  'section-title mt-[22px] mb-2.5 flex items-center gap-2 font-heading text-[12.5px] font-bold tracking-[0.06em] uppercase max-[601px]:font-sans max-[601px]:font-extrabold max-[601px]:tracking-[0.05em]';
/** Ссылка справа в заголовке раздела; -my-2/py-2 — палец попадает, а строка не становится выше */
export const sectionLink = '-my-2 inline-flex items-center gap-1 py-2 font-sans text-[14px] font-semibold tracking-normal text-primary normal-case no-underline';

/* ============================== Бар и выбор ============================== */

/** Сетка товаров: 2 → 3 (≥560) → 5 (≥900) колонок; с боковым меню на 1024–1279 — 4, на ≥1500 — 6 */
export const productGrid = 'grid grid-cols-2 gap-2 min-[560px]:grid-cols-3 min-[900px]:grid-cols-5 lg:max-[1280px]:grid-cols-4 min-[1500px]:grid-cols-6';
/** Плитка товара; в корзине — синяя рамка и подложка. Нажатие без мыши подсвечивает рамку */
export const productCard = (inCart?: boolean) =>
  cn(
    'relative flex min-h-[84px] min-w-0 flex-col gap-1 rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] p-3 text-left',
    '[transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:transition-none disabled:opacity-45 enabled:not-hover:active:border-primary',
    inCart && 'border-primary bg-[linear-gradient(0deg,var(--accent-soft),var(--accent-soft))] pb-[52px]',
    'enabled:hover:border-border-strong enabled:hover:[transform:translateY(-1px)] dark:enabled:hover:shadow-[0_10px_24px_-16px_rgba(0,0,0,0.9)] in-data-[theme=light]:enabled:hover:shadow-[0_10px_22px_-16px_rgba(22,34,56,0.45)]',
  );
export const productName = 'pr-[22px] leading-[1.25] font-semibold [overflow-wrap:anywhere]';
export const productPrice = 'mt-auto font-mono font-bold tracking-[-0.01em] tabular-nums';
export const productStock = (tone?: 'low' | 'out' | '') =>
  cn('text-[12px] text-muted-foreground', tone === 'low' && 'text-money-debt', tone === 'out' && 'text-money-out');
/** Сколько штук уже в корзине — кружок в углу плитки */
export const productQty = 'absolute top-2 right-2 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-[13px] font-bold text-white';
/** На плитке в корзине: «− 2» в правом нижнем углу; нажатие на саму плитку добавляет ещё одну */
export const productMinus =
  'absolute right-2 bottom-2 inline-flex items-center gap-0.5 rounded-full bg-primary p-0.5 pr-2.5 text-white shadow-[var(--shadow)] [&>b]:min-w-4 [&>b]:text-center [&>b]:font-mono [&>b]:text-[14px] [&>b]:tabular-nums [&>button]:grid [&>button]:size-9 [&>button]:place-items-center [&>button]:rounded-full [&>button]:bg-[rgba(255,255,255,0.18)] [&>button:active]:bg-[rgba(255,255,255,0.32)]';
/** «− 2 +» в строке корзины */
export const qtyBox =
  'inline-flex items-center gap-1 [&>b]:min-w-7 [&>b]:text-center [&>b]:font-mono [&>b]:tracking-[-0.01em] [&>b]:tabular-nums [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-[10px] [&>button]:bg-surface-3';
export const cartLine = 'flex items-center gap-2.5 border-b border-border py-2 last:border-b-0';
/** Подпись варианта с пояснением в <small> */
export const radioText = 'flex flex-col leading-[1.25] [&_small]:text-[12px] [&_small]:font-medium [&_small]:text-muted-foreground';

/* ============================== Отчёты ============================== */

/** «С — По» под фильтром периода */
export const periodPanel = 'mt-2.5 grid grid-cols-[1fr_1fr] gap-2.5';
/** Полосы-сравнения: подпись · полоса · сумма. Ширину полосы задаёт style у barFill */
export const barList = 'flex flex-col gap-2';
export const barRow = 'bar-row grid grid-cols-[minmax(80px,1fr)_2fr_auto] items-center gap-2.5 text-[14px]';
export const barTrack = 'bar-track h-2.5 overflow-hidden rounded-full bg-surface-3';
export const barFill = 'h-full rounded-full bg-primary';

/** Сумма «150 000 сум»; ноль — без цвета (красный «0 сум» в расходах выглядит как тревога) */
export function Money({ value, tone, signed }: { value: number; tone?: 'in' | 'out' | 'debt' | 'card' | 'auto'; signed?: boolean }) {
  const t = Math.round(value) === 0 ? undefined : tone === 'auto' ? (value > 0 ? 'in' : 'out') : tone;
  const abs = formatNumber(Math.abs(Math.round(value)));
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : value < 0 ? '−' : '';
  return <span className={cn('whitespace-nowrap tabular-nums', t && moneyTone[t])}>{`${sign}${abs} сум`}</span>;
}

export { errorMessage };
