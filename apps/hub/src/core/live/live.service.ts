import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import type { LiveEvent, LiveListener, LiveReplay } from './live.types.js';

/**
 * Живые данные (docs/ARCHITECTURE.md, «Живые данные»): сервер сам сообщает экранам бизнеса, что поменялось,
 * вместо того чтобы экраны раз в несколько секунд спрашивали «что нового».
 *
 * - Событие — только названия тем («sales», «audit»), без данных: данные экран берёт обычным запросом,
 *   где действуют вход и права. Поэтому событие ничего не раскрывает сотруднику без прав на раздел.
 * - Событие уходит только после успешного запроса (транзакция уже записана): изменения запроса копятся
 *   (collectChanges) и отправляются, когда обработчик ответил без ошибки. Откат — ничего не уходит.
 * - Изменения за короткое окно (FLUSH_MS) склеиваются в одно событие: пачка запросов — одно перечитывание.
 * - У событий номера: после обрыва экран присылает последний номер и получает пропущенное из короткой истории
 *   (HISTORY). Номер с другого запуска сервера или слишком старый — «reset»: экран перечитывает всё.
 * - Шина — в памяти процесса: на Render один экземпляр сервера. Станет несколько — заменить на LISTEN/NOTIFY
 *   (интерфейс publish/subscribe тот же).
 */

const FLUSH_MS = 150;
const HISTORY = 256;
/** Номер запуска сервера: номера событий прошлого запуска не путаются с новыми */
const BOOT = randomBytes(4).toString('hex');

interface Channel {
  seq: number;
  history: LiveEvent[];
  listeners: Set<LiveListener>;
  pending: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
}

const channels = new Map<number, Channel>();

function channel(businessId: number): Channel {
  let ch = channels.get(businessId);
  if (!ch) {
    ch = { seq: 0, history: [], listeners: new Set(), pending: new Set(), timer: null };
    channels.set(businessId, ch);
  }
  return ch;
}

function flush(ch: Channel) {
  ch.timer = null;
  if (!ch.pending.size) return;
  const seq = ++ch.seq;
  const ev: LiveEvent = { id: `${BOOT}.${seq}`, seq, topics: [...ch.pending].sort() };
  ch.pending.clear();
  ch.history.push(ev);
  if (ch.history.length > HISTORY) ch.history.shift();
  for (const l of ch.listeners) {
    try {
      l(ev);
    } catch {
      /* оборванное подключение не мешает остальным */
    }
  }
}

/** Сообщить экранам бизнеса, что поменялись темы (после записи в базу) */
export function publish(businessId: number, topics: Iterable<string>): void {
  const ch = channel(businessId);
  for (const t of topics) ch.pending.add(t);
  if (ch.pending.size && !ch.timer) ch.timer = setTimeout(() => flush(ch), FLUSH_MS);
}

/** Подписаться на события бизнеса; lastEventId — последний номер, который экран успел получить */
export function subscribe(businessId: number, lastEventId: string | undefined, listener: LiveListener): { replay: LiveReplay; unsubscribe: () => void } {
  const ch = channel(businessId);
  ch.listeners.add(listener);
  return { replay: replayFor(ch, lastEventId), unsubscribe: () => void ch.listeners.delete(listener) };
}

function replayFor(ch: Channel, lastEventId: string | undefined): LiveReplay {
  if (!lastEventId) return { kind: 'events', events: [] };
  const m = /^([0-9a-f]{8})\.(\d{1,12})$/.exec(lastEventId);
  if (!m || m[1] !== BOOT) return { kind: 'reset' };
  const seq = Number(m[2]);
  if (seq > ch.seq) return { kind: 'reset' };
  const oldest = ch.history[0]?.seq ?? ch.seq + 1;
  // Между seq и самым старым из истории есть события, которых уже нет
  if (seq < oldest - 1) return { kind: 'reset' };
  return { kind: 'events', events: ch.history.filter((e) => e.seq > seq) };
}

// ── Изменения запроса: копятся и уходят после успешного ответа ──

/** Темы запроса: по бизнесу (null — бизнес вошедшего сотрудника) */
type Changes = Map<number | null, Set<string>>;
const changesStore = new AsyncLocalStorage<Changes>();

/**
 * Отметить изменение темы. Внутри запроса — уйдёт, когда запрос ответит без ошибки; бизнес по умолчанию — вошедшего
 * сотрудника. Вне запроса (фоновые задачи) — сразу, и только с явным бизнесом: вызывать после записи в базу.
 */
export function changed(topic: string, businessId: number | null = null): void {
  const store = changesStore.getStore();
  if (store) {
    let set = store.get(businessId);
    if (!set) store.set(businessId, (set = new Set()));
    set.add(topic);
  } else if (businessId !== null) {
    publish(businessId, [topic]);
  }
}

/** Выполнить обработчик запроса, копя изменения; done — отправить их (успех) или нет (ошибка) */
export function collectChanges<T>(fn: () => Promise<T>): { result: Promise<T>; changes: Changes } {
  const changes: Changes = new Map();
  return { result: changesStore.run(changes, fn), changes };
}

/** Отправить накопленное запросом: темы без бизнеса — бизнесу вошедшего сотрудника */
export function publishChanges(changes: Changes, ownBusinessId: number | null): void {
  for (const [businessId, topics] of changes) {
    const target = businessId ?? ownBusinessId;
    if (target !== null && topics.size) publish(target, topics);
  }
}

/** Для тестов: отправить накопленное сейчас, не дожидаясь окна склейки */
export function flushLive(): void {
  for (const ch of channels.values()) {
    if (ch.timer) clearTimeout(ch.timer);
    flush(ch);
  }
}

/** Для тестов: забыть все каналы */
export function resetLive(): void {
  for (const ch of channels.values()) if (ch.timer) clearTimeout(ch.timer);
  channels.clear();
}

/**
 * Сколько раз в бизнесе что-то записали с запуска сервера. По этому числу шапка понимает, что посчитанное устарело: отметки времени
 * в базе не годятся — две отмены в одну секунду выглядят как одна, а исправленный долг времени не оставляет.
 */
const writes = new Map<number, number>();
export function countWrite(businessId: number | null | undefined): void {
  if (businessId) writes.set(businessId, (writes.get(businessId) ?? 0) + 1);
}
export const writesOf = (businessId: number | null): number => (businessId ? (writes.get(businessId) ?? 0) : 0);
