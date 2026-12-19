import type { ServerResponse } from 'node:http';
import type { NativeRoutes } from '../../http/native.js';
import { subscribe } from './live.service.js';
import type { LiveEvent } from './live.types.js';

/** Пустая строка раз в 25 с: прокси Render и браузер не считают поток заснувшим */
const HEARTBEAT_MS = 25_000;
/**
 * Поток живёт до 10 минут, потом экран сразу подключается заново со свежим токеном входа
 * (выключенный сотрудник или отозванный вход не слушает дольше); пропущенное за переподключение досылается
 */
const LIFETIME_MS = 10 * 60_000;
/** Больше потоков на одного сотрудника не держим: самый старый закрывается (зависшие вкладки) */
const PER_USER = 8;

interface Stream {
  res: ServerResponse;
  userId: number;
  close: () => void;
}

const streams = new Set<Stream>();

/** Закрыть все потоки — перед остановкой сервера, иначе он ждёт их до таймаута */
export function closeLiveStreams(): void {
  for (const s of [...streams]) s.close();
}

const frame = (ev: LiveEvent) => `id: ${ev.id}\nevent: change\ndata: ${JSON.stringify({ topics: ev.topics })}\n\n`;

/** Канал живых данных: поток событий (text/event-stream) о переменах в бизнесе вошедшего сотрудника */
export const liveRoutes: NativeRoutes = (r) => {
  r.get('/', {}, async (req, reply) => {
    const user = req.user!;
    if (user.businessId === null) return { ok: true, live: false };
    const businessId = user.businessId;
    const res = reply.raw;
    reply.hijack();

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    // no-transform — сжатие (compression) не копит поток в буфере; прокси тоже не буферизует
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.removeHeader('ETag');

    const write = (chunk: string) => {
      if (!res.writableEnded && !res.destroyed) res.write(chunk);
    };
    const header = req.headers['last-event-id'];
    const sub = subscribe(businessId, typeof header === 'string' ? header : undefined, (ev) => write(frame(ev)));

    let closed = false;
    const stream: Stream = {
      res,
      userId: user.id,
      close: () => {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        clearTimeout(life);
        sub.unsubscribe();
        streams.delete(stream);
        if (!res.writableEnded) res.end();
      },
    };
    const beat = setInterval(() => write(': \n\n'), HEARTBEAT_MS);
    const life = setTimeout(stream.close, LIFETIME_MS);
    res.once('close', stream.close);

    const mine = [...streams].filter((s) => s.userId === user.id);
    if (mine.length >= PER_USER) mine[0].close();
    streams.add(stream);

    write(': tillo\n\n');
    if (sub.replay.kind === 'reset') write('event: reset\ndata: {}\n\n');
    else for (const ev of sub.replay.events) write(frame(ev));
    return reply;
  });
};
