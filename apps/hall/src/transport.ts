import { createServer as createNetServer, type Server as NetServer, type Socket } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';
import type { Server as HttpServer } from 'node:http';
import type { TlsIdentity } from './cert.js';

/**
 * Один порт кассы — два способа подключиться: открытый (только с самого компьютера кассы) и шифрованный (TLS) — для всех
 * остальных: программы игровых ПК (wss) и экран кассы на планшете (https). По первому байту соединения видно, что это:
 * TLS начинается с 0x16. Открытое соединение с чужого адреса не обслуживается — касса отвечает переадресацией на https,
 * а программа ПК, пришедшая по ws://, соединения не получает: пароли кассира и ключи компьютеров по сети открытым текстом не идут.
 */

export interface MuxOptions {
  /** Свой ли адрес (по умолчанию — петля: 127.0.0.1, ::1); в проверках подменяется */
  isLocal?: (address: string | undefined) => boolean;
  host?: string;
  /** Сколько ждать первого байта от подключившегося */
  firstByteMs?: number;
}

export const isLoopback = (a: string | undefined): boolean => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';

/** Куда переадресовать открытый запрос: https на тот же адрес. Хост берётся из самого запроса, лишние знаки отбрасываются */
export function redirectResponse(first: Buffer): Buffer {
  const text = first.subarray(0, 4096).toString('latin1');
  const host = /^Host:[ \t]*([A-Za-z0-9.:\-[\]]{1,80})[ \t]*\r?$/im.exec(text)?.[1] ?? '';
  const path = /^[A-Z]{3,7} (\/[\x21-\x7e]{0,1000}) HTTP\//.exec(text)?.[1] ?? '/';
  const head = host ? `HTTP/1.1 308 Permanent Redirect\r\nLocation: https://${host}${path}\r\n` : 'HTTP/1.1 400 Bad Request\r\n';
  return Buffer.from(`${head}Content-Length: 0\r\nConnection: close\r\n\r\n`, 'latin1');
}

export function listenMux(http: HttpServer, port: number, identity: TlsIdentity, opts: MuxOptions = {}, onListening?: () => void): NetServer {
  const isLocal = opts.isLocal ?? isLoopback;
  const tls = createTlsServer({ key: identity.key, cert: identity.cert, minVersion: 'TLSv1.2' }, (secure) => {
    secure.on('error', () => {});
    http.emit('connection', secure);
  });
  // Программа без нужного шифрования или чужой клиент — рукопожатие не удалось; это не ошибка кассы
  tls.on('tlsClientError', () => {});
  const sockets = new Set<Socket>();
  const net = createNetServer((sock: Socket) => {
    sock.on('error', () => {});
    sockets.add(sock);
    sock.once('close', () => sockets.delete(sock));
    const timer = setTimeout(() => sock.destroy(), opts.firstByteMs ?? 10_000);
    sock.once('data', (first: Buffer) => {
      clearTimeout(timer);
      sock.pause();
      sock.unshift(first);
      if (first[0] === 0x16) {
        tls.emit('connection', sock);
      } else if (isLocal(sock.remoteAddress)) {
        http.emit('connection', sock);
      } else {
        sock.end(redirectResponse(first));
        return;
      }
      process.nextTick(() => sock.resume());
    });
    sock.once('close', () => clearTimeout(timer));
  });
  // Остановка кассы не ждёт, пока все откроют и закроют свои соединения
  const closeNet = net.close.bind(net);
  net.close = (cb) => {
    for (const s of sockets) s.destroy();
    return closeNet(cb);
  };
  net.listen({ port, host: opts.host }, onListening);
  // Сам http-сервер порт не слушает (его слушает net выше), а экран спрашивает у него адрес — отвечаем настоящим
  http.address = () => net.address();
  // Закрытие кассы закрывает и порт, и серверы по обе стороны
  http.once('close', () => net.close());
  net.once('close', () => tls.close());
  return net;
}

/** Свободен ли порт кассы (0 — любой, всегда свободен) */
export function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createNetServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, () => probe.close(() => resolve(true)));
  });
}
