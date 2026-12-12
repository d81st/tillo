import { createSignal } from 'solid-js';
import { errorMessage } from '../../../shared/api';
import type { ConfirmFn } from '../../../shared/ui/confirm';
import type { ToastApi } from '../../../shared/ui/feedback';
import { useShell } from '../../shell';

/** Уведомления оболочки (Sonner): на телефоне сверху, на компьютере справа внизу */
export function useToast(): ToastApi {
  return useShell().toast;
}

/** Подтверждение действия окном оболочки (с причиной, если она нужна) */
export function useConfirm(): ConfirmFn {
  return useShell().confirm;
}

/** Выполнить действие (как useAction): блокировка кнопки на время запроса, тост при успехе, ошибка — тостом */
export function useAction() {
  const toast = useToast();
  const [pending, setPending] = createSignal(false);
  let busy = false;
  const run = async <T>(fn: () => Promise<T>, opts: { success?: string; onError?: (e: unknown) => boolean | void } = {}): Promise<T | undefined> => {
    if (busy) return undefined; // защита от двойного тапа
    busy = true;
    setPending(true);
    try {
      const r = await fn();
      if (opts.success) toast.success(opts.success);
      return r;
    } catch (err) {
      if (!opts.onError || !opts.onError(err)) toast.error(errorMessage(err));
      return undefined;
    } finally {
      busy = false;
      setPending(false);
    }
  };
  return { run, pending };
}
