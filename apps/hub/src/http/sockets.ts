import { STATUS_CODES, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { errorResponse } from '../middleware/errors.js';

/**
 * Постоянные подключения установленных приложений (WebSocket; учебник, глава 42). Экранам сайта хватает потока событий
 * `/api/live`, а касса зала держит одно подключение для всего обмена: и сайт пишет ей сам, и она — ему.
 *
 * Правило: через подключение идут те же адреса API, что и обычными запросами (`call`), — вторых обработчиков,
 * проверок и форматов нет. Поэтому приложение в любой момент может вернуться к обычным запросам.
 */

/** Запрос к API от имени подключения: те же проверки, ограничения и журнал, что у обычного запроса */
type SocketCall = (method: 'GET' | 'POST' | 'PUT', url: string, headers: Record<string, string>, body?: unknown) => Promise<{ status: number; data: unknown }>;

/** Адрес подключения: проверить, кто пришёл (бросить HttpError — отказ обычным ответом), и вернуть, что делать с подключением */
export type SocketAccept = (req: IncomingMessage, call: SocketCall) => Promise<(ws: WebSocket) => void>;
export type SocketMounts = ReadonlyArray<readonly [path: string, accept: SocketAccept]>;

/** Столько же, сколько у тела обычного запроса (http/native.ts), и немного на обёртку */
const MAX_FRAME = 210 * 1024;
/** Прокси Render закрывает молчащие подключения; не ответил на два подряд — подключение мёртвое */
const PING_MS = 25_000;

function refuse(socket: Duplex, status: number, body: unknown) {
  const text = JSON.stringify(body);
  socket.once('finish', () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ''}\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
  );
}

export function mountSockets(server: FastifyInstance, mounts: SocketMounts): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });
  const alive = new WeakSet<WebSocket>();

  server.server.on('upgrade', (req, socket, head) => {
    const lost = () => socket.destroy();
    socket.on('error', lost);
    const path = (req.url ?? '').split('?')[0];
    const accept = mounts.find(([p]) => p === path)?.[1];
    if (!accept) return refuse(socket, 404, { error: 'Не найдено', code: 'NOT_FOUND' });

    // Адрес и протокол клиента — из исходного запроса: от них зависят ограничение частоты и ссылки в ответах
    const from: Record<string, string> = {};
    for (const h of ['host', 'x-forwarded-for', 'x-forwarded-proto', 'user-agent']) {
      const v = req.headers[h];
      if (typeof v === 'string') from[h] = v;
    }
    const call: SocketCall = async (method, url, headers, body) => {
      const res = await server.inject({
        method,
        url,
        headers: { ...from, ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        payload: body === undefined ? undefined : JSON.stringify(body),
        remoteAddress: req.socket.remoteAddress,
      });
      return { status: res.statusCode, data: res.body ? (JSON.parse(res.body) as unknown) : null };
    };
    accept(req, call).then(
      (open) => {
        if (socket.destroyed) return;
        socket.off('error', lost);
        wss.handleUpgrade(req, socket, head, (ws) => {
          alive.add(ws);
          ws.on('pong', () => alive.add(ws));
          // Битый кадр или обрыв — подключение закроется само; без обработчика упал бы сервер
          ws.on('error', () => ws.terminate());
          open(ws);
        });
      },
      (err: unknown) => {
        const { status, body } = errorResponse(err, { method: 'GET', path });
        refuse(socket, status, body);
      },
    );
  });

  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) ws.terminate();
      else {
        alive.delete(ws);
        ws.ping();
      }
    }
  }, PING_MS);
  beat.unref();

  // Остановка сервера ждёт все подключения: закрываем сами, приложение подключится к новому запуску
  server.addHook('preClose', (done) => {
    clearInterval(beat);
    for (const ws of wss.clients) {
      ws.close(1001);
      setTimeout(() => ws.terminate(), 500).unref();
    }
    done();
  });
}
