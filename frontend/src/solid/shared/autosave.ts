import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { createLiveQuery, type LiveQuery } from './hooks';

export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Форма настроек, которая сохраняется сама (через delay после последнего изменения), — на живых данных.
 *
 * Значения формы берутся с сервера и обновляются, когда их поменяли в другом окне или другой человек (темы topics),
 * но только пока здесь нет несохранённых правок: то, что сейчас вводят, живые перемены не стирают. Своё сохранение
 * не возвращается в форму эхом: после него запоминается то, что лежит на сервере, и тот же ответ живого обновления
 * форму уже не трогает (иначе, например, обрезанный пробел в конце названия пропадал бы посреди набора).
 */
export function createAutosaveForm<S, F>(o: {
  fetch: () => Promise<S>;
  topics: string[];
  /** Поля формы из данных сервера */
  toForm: (s: S) => F;
  /** Можно ли сохранить сейчас (права, форма без ошибок); проверяется, когда подходит время сохранения */
  ready: (f: F) => boolean;
  /** Сохранить; вернуть данные сервера после сохранения, если сервер их отдаёт (иначе форма перечитает их сама) */
  save: (f: F) => Promise<S | void>;
  /** Ошибка сохранения (поле уже отмечено в error()) — например, тост, если она не про поле */
  onError?: (e: unknown) => void;
  delay?: number;
}): {
  q: LiveQuery<S>;
  form: Accessor<F | null>;
  /** Изменить поля формы — правка пользователя: сохранится сама */
  set: (patch: Partial<F>) => void;
  status: Accessor<AutosaveStatus>;
  /** Ошибка сервера при последнем сохранении: поле (если сервер его назвал) и текст */
  error: Accessor<{ field?: string; message: string } | null>;
  /** Есть несохранённые правки */
  dirty: Accessor<boolean>;
} {
  const q = createLiveQuery({ fetch: o.fetch, topics: o.topics });
  const [form, setForm] = createSignal<F | null>(null);
  const [status, setStatus] = createSignal<AutosaveStatus>('idle');
  const [error, setError] = createSignal<{ field?: string; message: string } | null>(null);
  const [edits, setEdits] = createSignal(0);
  let savedEdits = 0;
  let saving = false;
  let baseline = '';
  const dirty = () => edits() !== savedEdits;

  // Данные сервера целиком: reconcile оставляет тот же объект, поэтому следим за содержимым
  const snapshot = createMemo(() => {
    const d = q.data();
    return d ? JSON.stringify(d) : '';
  });
  const accept = (snap: string) => {
    if (!snap || snap === baseline || dirty() || saving) return;
    baseline = snap;
    setForm(() => o.toForm(structuredClone(unwrap(q.data())) as S));
  };
  createEffect(on(snapshot, accept));

  const set = (patch: Partial<F>) => {
    const f = form();
    if (!f) return;
    setForm(() => ({ ...f, ...patch }));
    setStatus('idle');
    setEdits((n) => n + 1);
  };

  const save = async () => {
    const f = form();
    if (!f || !dirty() || !o.ready(f)) return;
    const at = edits();
    saving = true;
    setStatus('saving');
    try {
      const fresh = (await o.save(f)) ?? (await o.fetch());
      baseline = JSON.stringify(fresh);
      if (edits() === at) savedEdits = at;
      setError(null);
      setStatus('saved');
    } catch (e) {
      const ae = e as { field?: string; message?: string };
      setError({ field: ae.field, message: ae.message ?? 'Не сохранилось' });
      setStatus('error');
      o.onError?.(e);
    } finally {
      saving = false;
    }
    // Пока сохраняли, пришли чужие перемены, а своих правок больше нет — показать их
    accept(snapshot());
  };

  // Каждая правка откладывает сохранение: сохраняется то, что осталось через delay после последней
  createEffect(
    on(edits, () => {
      if (!dirty()) return;
      const t = setTimeout(() => void save(), o.delay ?? 900);
      onCleanup(() => clearTimeout(t));
    }),
  );

  return { q, form, set, status, error, dirty };
}
