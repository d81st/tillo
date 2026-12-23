import { createSignal } from 'solid-js';
import { apiEvents, getToken, refreshToken } from '../../shared/api';

/**
 * Канал живых данных (docs/ARCHITECTURE.md, «Живые данные»): один поток /api/live на вкладку для всех экранов.
 * Сервер присылает только названия тем («audit», «sales»), экран по ним перечитывает свои данные обычным запросом.
 *
 * - Поток — через fetch, а не EventSource: EventSource не умеет заголовок входа (Authorization).
 * - Обрыв — переподключение с последним номером (Last-Event-ID): сервер досылает пропущенное или присылает reset —
 *   тогда перечитывают все. Паузы между попытками растут до 30 с; без сети — ждём её появления.
 * - Скрытая вкладка через минуту отключается (телефон всё равно рвёт фоновые соединения), при возврате — подключение
 *   с досылкой.
 * - Сменился вход (другой бизнес, выход) — поток переоткрывается с новым токеном.
 * - Пока потока нет, connected() = false — экраны опрашивают сервер как раньше (createLiveQuery).
 */

export type LiveReason = 'change' | 'reset';
type Listener = { topics: Set<string>; fn: (reason: LiveReason) => void };

const listeners = new Set<Listener>();
const [connected, setConnected] = createSignal(false);
/** Поток открыт: экраны с темами не опрашивают сервер */
export const liveConnected = connected;

let lastId: string | null = null;
let abort: AbortController | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let started = false;

const BACKOFF_MS = [1000, 2000, 5000, 10_000, 30_000];
/** Сервер перезапустился — каналы закрылись у всех сразу. Возвращаемся вразнобой, иначе все экраны перечитывают всё в одну секунду */
const SPREAD_MS = 3000;
/** Последний экран ушёл — поток держим ещё немного: переход между разделами не рвёт его */
const IDLE_MS = 5000;
const HIDDEN_MS = 60_000;

let onEvery: ((topics: string[] | null) => void) | null = null;
/** Каждая перемена, даже если её раздел сейчас не открыт (null — могли пропустить что угодно): кэш помечает своё устаревшим */
export function watchEveryChange(fn: (topics: string[] | null) => void): void {
  onEvery = fn;
}

function notify(reason: LiveReason, topics?: string[]) {
  onEvery?.(reason === 'reset' ? null : (topics ?? []));
  for (const l of [...listeners]) {
    if (reason === 'reset' || topics?.some((t) => l.topics.has(t))) l.fn(reason);
  }
}

function wanted(): boolean {
  return listeners.size > 0 && document.visibilityState !== 'hidden' && !!getToken();
}

function stop() {
  abort?.abort();
  abort = null;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  setConnected(false);
}

function scheduleRetry() {
  setConnected(false);
  onEvery?.(null);
  if (retryTimer || !wanted()) return;
  const wait = BACKOFF_MS[Math.min(attempt++, BACKOFF_MS.length - 1)] * (0.5 + Math.random());
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (navigator.onLine) void connect();
  }, wait);
}

/** Разбор потока: блоки через пустую строку, строки «поле: значение», строки с «:» в начале — сердцебиение */
function parseBlock(block: string): { event: string; id?: string; data?: string } | null {
  let event = 'message';
  let id: string | undefined;
  let data: string | undefined;
  let any = false;
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const at = line.indexOf(':');
    const field = at < 0 ? line : line.slice(0, at);
    const value = at < 0 ? '' : line.slice(at + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'id') id = value;
    else if (field === 'data') data = data === undefined ? value : `${data}\n${value}`;
    any = true;
  }
  return any ? { event, id, data } : null;
}

async function connect(): Promise<void> {
  if (abort || !wanted()) return;
  const ctl = new AbortController();
  abort = ctl;
  const first = lastId === null;
  try {
    let res = await open(ctl);
    if (res.status === 401 && (await refreshToken())) res = await open(ctl);
    if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
      if (abort === ctl) abort = null;
      // Сервер перезапускается или прокси не достучался (5xx) — обычные паузы; нет входа, прав или потока
      // (4xx, ответ не поток) — остаёмся на опросе и пробуем редко
      if (res.status < 500) attempt = Math.max(attempt, BACKOFF_MS.length - 1);
      scheduleRetry();
      return;
    }
    attempt = 0;
    setConnected(true);
    // Первое подключение вкладки: изменения между загрузкой экрана и открытием потока могли пройти мимо
    if (first) notify('reset');
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value.replace(/\r\n?/g, '\n');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const frame = parseBlock(buf.slice(0, i));
        buf = buf.slice(i + 2);
        if (!frame) continue;
        if (frame.id) lastId = frame.id;
        if (frame.event === 'reset') notify('reset');
        else if (frame.event === 'change' && frame.data) {
          try {
            notify('change', (JSON.parse(frame.data) as { topics?: string[] }).topics ?? []);
          } catch {
            /* битый кадр — пропускаем */
          }
        }
      }
    }
    // Сервер закрыл поток (раз в 10 минут или перезапуск) — заново почти сразу, пропущенное дошлёт
    if (abort === ctl) {
      abort = null;
      setConnected(false);
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connect();
      }, Math.random() * SPREAD_MS);
    }
  } catch {
    if (abort !== ctl) return; // закрыли сами
    abort = null;
    scheduleRetry();
  }
}

function open(ctl: AbortController): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'text/event-stream' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (lastId) headers['Last-Event-ID'] = lastId;
  return fetch('/api/live', { headers, credentials: 'same-origin', cache: 'no-store', signal: ctl.signal });
}

function ensure() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (wanted() && !abort && !retryTimer) void connect();
}

function startOnce() {
  if (started) return;
  started = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (!hiddenTimer) hiddenTimer = setTimeout(() => ((hiddenTimer = null), stop()), HIDDEN_MS);
    } else {
      if (hiddenTimer) clearTimeout(hiddenTimer);
      hiddenTimer = null;
      ensure();
    }
  });
  window.addEventListener('online', () => {
    attempt = 0;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    ensure();
  });
  // Другой вход (бизнес, сотрудник) или выход: поток со старым токеном больше не наш
  apiEvents.addEventListener('token', () => {
    stop();
    lastId = null;
    attempt = 0;
    ensure();
  });
}

/**
 * Подписка экрана на темы: fn вызывается, когда сервер сообщил о переменах в одной из тем, или reset (перечитать всё).
 * Возвращает отписку; последний ушедший экран через IDLE_MS закрывает поток.
 */
export function onLive(topics: string[], fn: (reason: LiveReason) => void): () => void {
  startOnce();
  const l: Listener = { topics: new Set(topics), fn };
  listeners.add(l);
  ensure();
  return () => {
    listeners.delete(l);
    if (!listeners.size && !idleTimer) idleTimer = setTimeout(() => ((idleTimer = null), listeners.size ? undefined : stop()), IDLE_MS);
  };
}
