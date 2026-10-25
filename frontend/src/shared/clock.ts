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
