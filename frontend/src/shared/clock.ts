/**
 * Смещение серверного времени: таймеры тикают по часам сервера, а не телефона.
 * Как в NTP: из замеров берём тот, у которого запрос шёл быстрее всего (меньше погрешность),
 * иначе каждый медленный ответ сдвигал бы часы, и секунды прыгали бы назад или замирали.
 */
let serverOffset = 0;
let best: { rtt: number; at: number } | null = null;
/** Лучший замер устаревает: часы телефона могли уйти, пересверяемся по свежим ответам */
const SAMPLE_TTL = 10 * 60_000;

/** Время сервера из ответа: sentAt/receivedAt — когда запрос ушёл и пришёл ответ (по часам телефона) */
export function setServerNow(iso: string | null | undefined, sentAt?: number, receivedAt = Date.now()) {
  if (!iso) return;
  const server = new Date(iso).getTime();
  if (!Number.isFinite(server)) return;
  const rtt = sentAt !== undefined ? Math.max(0, receivedAt - sentAt) : 5_000;
  const offset = server - (sentAt !== undefined ? (sentAt + receivedAt) / 2 : receivedAt);
  if (best && rtt > best.rtt * 1.5 + 50 && receivedAt - best.at < SAMPLE_TTL) return;
  // Мелкая поправка не дёргает секунды туда-сюда: двигаем часы, только если разница заметна
  if (best && Math.abs(offset - serverOffset) < 250) {
    best = { rtt: Math.min(rtt, best.rtt), at: receivedAt };
    return;
  }
  serverOffset = offset;
  best = { rtt, at: receivedAt };
}

export function serverNow(): number {
  return Date.now() + serverOffset;
}

/**
 * Общие часы для всех таймеров: один отсчёт на всё приложение, тик ровно на смене секунды.
 * Пока вкладка скрыта (экран заблокирован, другое приложение) — часы стоят и не тратят батарею;
 * при возврате на вкладку / разблокировке экрана — сразу свежее время и дальше раз в секунду.
 * Опоздавший таймер (браузер экономит батарею) просто тикает с опозданием — без постоянных кадров.
 */
const tickers = new Set<() => void>();
let tickTimer: ReturnType<typeof setTimeout> | undefined;

function tick() {
  tickers.forEach((fn) => fn());
}

function schedule() {
  clearTimeout(tickTimer);
  if (!tickers.size || document.visibilityState === 'hidden') return;
  // До начала следующей секунды по часам сервера (+15 мс, чтобы точно попасть после смены)
  const wait = 1000 - (serverNow() % 1000) + 15;
  tickTimer = setTimeout(() => {
    tick();
    schedule();
  }, wait);
}

function wake() {
  if (document.visibilityState === 'hidden') {
    clearTimeout(tickTimer);
    return;
  }
  tick();
  schedule();
}

/** Подписка на тик часов (раз в секунду по серверу, на скрытой вкладке — пауза); возвращает отписку. Общая для React и Solid */
export function onSecond(fn: () => void): () => void {
  tickers.add(fn);
  if (tickers.size === 1) {
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    schedule();
  }
  return () => {
    tickers.delete(fn);
    if (!tickers.size) {
      clearTimeout(tickTimer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pageshow', wake);
    }
  };
}
