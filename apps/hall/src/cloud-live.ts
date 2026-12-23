import { WebSocket } from 'ws';

/**
 * Постоянное подключение кассы к сайту (учебник, глава 42; сторона сайта — modules/pchall/pchall.live.device.ts).
 * Через него идут те же вызовы /api/club-app, что и обычными запросами, и сайт сам говорит, когда на нём что-то
 * поменялось. Подключения нет (старый сайт, прокси клуба режет WebSocket, обрыв) — касса работает обычными запросами:
 * ничего из учёта от него не зависит.
 */

/** Метки «что нового на сайте» — те же, что в ответе на отметку «на связи» */
export interface SiteNews {
  online?: { on: boolean; title: string; test: boolean };
  pricesVersion?: number;
  productsHash?: string;
  staffHash?: string;
  /** Метка фирменного стиля; '' — обычный вид; старый сайт не присылает */
  brand?: string;
  onlineTopupsPaid?: number;
  /** Поменяли лимиты долга */
  credit?: boolean;
}

export interface LiveAnswer {
  status: number;
  data: unknown;
}

export interface LiveOptions {
  url: string;
  timeoutMs: number;
  onNews: (news: SiteNews) => void;
  /** Подключение закрылось: сайт отключил кассу (ключ, модуль) или обрыв */
  onClose: (refused: boolean) => void;
}

/** Сайт пингует раз в 25 секунд; молчит дольше — подключение мёртвое, хотя система этого ещё не заметила */
const SILENCE_MS = 70_000;
const RETRY_MIN_MS = 3_000;
const RETRY_MAX_MS = 5 * 60_000;

export class CloudLive {
  private ws: WebSocket | null = null;
  private key = '';
  private nextId = 0;
  private readonly waiting = new Map<number, { done: (a: LiveAnswer) => void; fail: () => void; timer: NodeJS.Timeout }>();
  private silence: NodeJS.Timeout | null = null;
  private failures = 0;
  private retryAt = 0;

  constructor(private readonly o: LiveOptions) {}

  get ready(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Держать подключение с этим ключом: нет — подключиться, но после неудач всё реже (зал из десятков клубов не ломится разом) */
  keep(key: string): void {
    if (this.ws && this.key !== key) this.drop();
    if (this.ws || Date.now() < this.retryAt) return;
    this.key = key;
    // Ключ — в заголовке, а не в адресе: адреса попадают в журналы
    const ws = new WebSocket(`${this.o.url.replace(/^http/, 'ws')}/api/club-app/live`, {
      headers: { 'X-App-Key': key },
      handshakeTimeout: 15_000,
      maxPayload: 8 * 1024 * 1024,
      perMessageDeflate: false,
      followRedirects: false,
    });
    this.ws = ws;
    ws.on('open', () => this.alive(ws));
    ws.on('ping', () => this.alive(ws));
    ws.on('message', (raw) => {
      if (this.ws !== ws) return;
      this.alive(ws);
      this.receive(String(raw));
    });
    ws.on('error', () => {}); // причина не важна: следом придёт close
    ws.on('close', (code) => this.closed(ws, code));
  }

  /** Вызов через подключение. null — ответа не будет (обрыв, тишина): прошёл ли запрос, неизвестно */
  call(method: string, path: string, body?: unknown, timeoutMs = this.o.timeoutMs): Promise<LiveAnswer | null> {
    const ws = this.ws;
    if (!ws || !this.ready) return Promise.resolve(null);
    const id = ++this.nextId;
    return new Promise((resolve) => {
      const end = (a: LiveAnswer | null) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(a);
      };
      // Сайт не ответил вовремя — подключению больше не верим, следующий вызов пойдёт обычным запросом
      const timer = setTimeout(() => ws.terminate(), timeoutMs);
      this.waiting.set(id, { done: end, fail: () => end(null), timer });
      ws.send(JSON.stringify({ id, method, path, body }));
    });
  }

  /** Закрыть и не подключаться, пока не попросят (отключили от сайта, остановка кассы) */
  drop(): void {
    const ws = this.ws;
    this.ws = null;
    this.retryAt = 0;
    this.failures = 0;
    this.forget();
    // terminate у ещё не открытого подключения сообщает ошибку — обработчик выше её гасит
    ws?.terminate();
  }

  private alive(ws: WebSocket): void {
    if (this.silence) clearTimeout(this.silence);
    this.silence = setTimeout(() => ws.terminate(), SILENCE_MS);
    this.silence.unref();
  }

  private receive(text: string): void {
    let m: { t?: string; id?: number; status?: number; data?: unknown } & SiteNews;
    try {
      m = JSON.parse(text) as typeof m;
    } catch {
      return;
    }
    // Связь проверена по-настоящему, только когда сайт что-то сказал: иначе прокси, рвущий подключения, обнулял бы паузу
    this.failures = 0;
    if (m.t === 'news') this.o.onNews(m);
    else if (typeof m.id === 'number') this.waiting.get(m.id)?.done({ status: m.status ?? 500, data: m.data });
  }

  private forget(): void {
    if (this.silence) clearTimeout(this.silence);
    this.silence = null;
    for (const w of [...this.waiting.values()]) w.fail();
  }

  private closed(ws: WebSocket, code: number): void {
    if (this.ws !== ws) return;
    this.ws = null;
    this.forget();
    const pause = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** this.failures++);
    this.retryAt = Date.now() + pause * (0.5 + Math.random() / 2);
    this.o.onClose(code === 4401 || code === 4403);
  }
}
