import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { toast as sonner } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { ApiError, errorMessage } from '../api';
import { useMediaQuery } from '../hooks';

export interface ToastApi {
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
