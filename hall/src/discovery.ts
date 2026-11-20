import { randomUUID } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';

/**
 * Поиск кассы в сети клуба. Программа игрового ПК при установке не знает адреса кассы: она шлёт
 * широковещательный UDP-запрос «TILLO-HALL?» на порт 4791, касса отвечает своим портом и названием клуба,
 * а адрес программа берёт из ответа. Дальше — подключение кодом, как обычно: найти кассу — не значит войти в неё.
 *
 * Ответ — только порт и название клуба; на мусор и большие пакеты касса не отвечает, ответов — не больше
 * 20 в секунду, чтобы её нельзя было использовать для засорения сети.
 */

export const DISCOVERY_PORT = 4791;
export const DISCOVERY_ASK = 'TILLO-HALL?';

export interface DiscoveryReply {
  t: 'tillo-hall';
  v: 1;
  /** Порт кассы: экран — http, компьютеры — ws://…/agent */
  port: number;
  club: string;
  /**
   * Номер этого запуска кассы. У компьютера кассы бывает несколько сетей (кабель, Wi-Fi, виртуальные адаптеры) —
   * тогда ответ приходит с каждого адреса, и по номеру ПК понимает, что касса одна
   */
  id: string;
  /** Постоянный номер кассы: компьютер ищет именно свою кассу, когда её адрес сменился */
  hall?: string;
}

export interface Discovery {
  /** Порт, на котором касса слушает запросы (0 при запуске — любой свободный, для проверок) */
  port: number;
  close(): Promise<void>;
}

export function startDiscovery(opts: { httpPort: number; club: () => string; hall?: () => string; udpPort?: number; host?: string }): Promise<Discovery> {
  const sock: Socket = createSocket({ type: 'udp4', reuseAddr: true });
  let windowStart = Date.now();
  let replies = 0;
  const id = randomUUID();
  sock.on('message', (msg, from) => {
    if (msg.length > 64 || msg.toString('utf8').trim() !== DISCOVERY_ASK) return;
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      replies = 0;
    }
    if (++replies > 20) return;
    const reply: DiscoveryReply = { t: 'tillo-hall', v: 1, port: opts.httpPort, club: opts.club().slice(0, 60), id, ...(opts.hall ? { hall: opts.hall() } : {}) };
    sock.send(JSON.stringify(reply), from.port, from.address);
  });
  // Касса без сети или порт занят другой программой — работает дальше, адрес на ПК вводят вручную
  sock.on('error', (err) => console.error('[discovery] поиск кассы в сети недоступен:', err.message));
  return new Promise((resolve) => {
    sock.bind(opts.udpPort ?? DISCOVERY_PORT, opts.host ?? '0.0.0.0', () => {
      resolve({
        port: sock.address().port,
        close: () => new Promise<void>((done) => sock.close(() => done())),
      });
    });
  });
}
