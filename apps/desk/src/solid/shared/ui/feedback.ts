import { batch, createSignal } from 'solid-js';
import { ApiError, errorMessage } from '../../../shared/api';
import type { ConfirmFn } from '../../../shared/ui/feedback.types';
import type { ToastApi } from '../../../shared/ui/feedback.types';
import { useShell } from '../../shell';
import { askShift } from '../shift';
import { whileAsking, whileWriting } from './wait.solid';

/** Уведомления оболочки (Sonner): на телефоне сверху, на компьютере справа внизу */
export function useToast(): ToastApi {
  return useShell().toast;
}

/** Подтверждение действия окном оболочки (с причиной, если она нужна) */
export function useConfirm(): ConfirmFn {
  const { confirm } = useShell();
  return (o) => whileAsking(confirm(o));
}

/** Выполнить действие (как useAction): блокировка кнопки на время запроса, тост при успехе, ошибка — тостом */
export function useAction() {
  const toast = useToast();
  const { auth } = useShell();
  /** Смена не открыта — с кнопкой открыть её здесь же; кому нельзя, тому — кого позвать */
  const say = (err: unknown) => {
    if (!(err instanceof ApiError) || err.code !== 'NO_SHIFT') return toast.error(errorMessage(err));
    if (auth().can('shift.open')) toast.fix('Смена не открыта — без неё деньги не принять', 'Открыть смену', askShift);
    else toast.error('Смена не открыта. Её открывает кассир или администратор.');
  };
  const [pending, setPending] = createSignal(false);
  let busy = false;
  const run = async <T>(fn: () => Promise<T>, opts: { success?: string; onError?: (e: unknown) => boolean | void } = {}): Promise<T | undefined> => {
    if (busy) return undefined; // защита от двойного тапа
    busy = true;
    setPending(true);
    try {
      const r = await whileWriting(fn);
      if (opts.success) toast.success(opts.success);
      return r;
    } catch (err) {
      if (!opts.onError || !opts.onError(err)) say(err);
      return undefined;
    } finally {
      busy = false;
      setPending(false);
    }
  };
  return { run, pending };
}

/**
 * «Ещё один»: блюдо в заказ, товар на номер, «+» и «−» (учебник, глава 72). useAction второе нажатие отбрасывает — для «Принять оплату» это
 * защита, а здесь пропадало бы блюдо: официант нажал трижды, в заказе два. Тут ни одно касание не теряется: оно сразу видно (waiting), на
 * сервер уходят по очереди, накопленное на одну кнопку — одним запросом.
 */
export function useTaps() {
  const { run } = useAction();
  const [waiting, setWaiting] = createSignal<Readonly<Record<string, number>>>({});
  let queue: Array<{ key: string; send: (n: number) => Promise<unknown>; done?: (r: never) => void }> = [];
  let working: Promise<void> | null = null;
  const add = (key: string, n: number) => setWaiting((w) => ({ ...w, [key]: (w[key] ?? 0) + n }));
  const work = async () => {
    for (let t = queue[0]; t; t = queue[0]) {
      const { key, send, done } = t;
      queue = queue.filter((x) => x.key !== key);
      const n = waiting()[key] ?? 0;
      // «+» и «−» подряд — на сервер идти не с чем
      const r = n ? await run(() => send(n)) : undefined;
      batch(() => {
        if (r !== undefined) done?.(r as never);
        add(key, -n);
      });
    }
    working = null;
  };
  return {
    /** Коснулись: n — сколько прибавить (или убрать), send(n) — отправить накопленное, done — ответ сервера */
    tap: <T>(key: string, n: number, send: (n: number) => Promise<T>, done?: (r: T) => void) => {
      add(key, n);
      queue.push({ key, send, done: done as (r: never) => void });
      working ??= work();
    },
    /** Нажато, но ещё не записано */
    waiting: (key: string) => waiting()[key] ?? 0,
    all: waiting,
    /** Дождаться всех касаний: «На кухню» отправляет и те, что ещё в пути */
    settled: async () => {
      while (working) await working;
    },
  };
}

/** Правило поля формы: [поле, текст ошибки или пусто] */
export type FieldRule = readonly [field: string, error: string | null | undefined | false];

/**
 * Ошибки формы: свои проверки (rules — функция, пересчитывается на лету) и ошибка поля
 * с сервера. Свои ошибки видны после первой попытки отправить; серверная — до следующей отправки.
 */
export function useFormError(rules: () => readonly FieldRule[] = () => []) {
  const [err, setErr] = createSignal<{ field?: string; message: string } | null>(null);
  const [attempted, setAttempted] = createSignal(false);
  const clientErrors = () => {
    const out: Record<string, string> = {};
    for (const [f, e] of rules()) if (e && !out[f]) out[f] = e;
    return out;
  };
  const hasErrors = () => Object.keys(clientErrors()).length > 0;
  const handle = (e: unknown): boolean => {
    if (e instanceof ApiError && e.field) {
      setErr({ field: e.field, message: e.message });
      return true;
    }
    setErr(null);
    return false;
  };
  const of = (...fields: string[]): string | undefined => {
    if (attempted()) {
      const ce = clientErrors();
      for (const f of fields) if (ce[f]) return ce[f];
    }
    const e = err();
    return e && e.field && fields.includes(e.field) ? e.message : undefined;
  };
  const valid = (): boolean => {
    setAttempted(true);
    setErr(null);
    if (hasErrors()) {
      // Показать первое неверное поле (в шторке оно может быть ниже экрана)
      setTimeout(() => document.querySelector('[data-field-error]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
    }
    return !hasErrors();
  };
  const reset = () => {
    setAttempted(false);
    setErr(null);
  };
  return { error: err, setError: setErr, handle, of, valid, hasErrors, reset, clear: () => setErr(null) };
}
