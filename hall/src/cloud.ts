import { createHash } from 'node:crypto';
import type { Db } from './db.js';
import { HallError, type Hall } from './hall.js';

/**
 * Связь кассы с сайтом Tillo. Зал работает и без интернета: сайт получает копию — список компьютеров,
 * их статусы и завершённые сессии. Сессии ждут в очереди (в базе кассы), пока сайт их не подтвердит;
 * номер сессии (extId) — ключ, поэтому повторная отправка ничего не удваивает.
 *
 * Ключ приложения лежит в базе кассы открытым текстом — его нужно предъявлять сайту при каждом запросе.
 * Наружу (в экран кассы, в журнал) он не отдаётся; отозвать его можно на сайте.
 */

export interface CloudStatus {
  /** Касса подключена к сайту кодом */
  linked: boolean;
  /** Сайт отключил это приложение — нужно подключить заново новым кодом */
  revoked: boolean;
  url: string;
  app: string;
  business: string;
  pairedAt: number | null;
  /** Когда сайт последний раз ответил на полный обмен */
  lastOkAt: number | null;
  lastError: string | null;
  /** Завершённые сессии и движения по балансу гостей, которые сайт ещё не получил */
  pending: number;
  /** Что сайт отклонил, — причина видна в настройках */
  rejected: number;
  /** Насколько часы кассы расходятся с часами сайта (плюс — спешат); null — ещё не сверяли */
  clockSkewMs: number | null;
}

export interface CloudOptions {
  /** Адрес сайта. Только https; http — лишь для проверки на этом же компьютере */
  url?: string;
  fetch?: typeof fetch;
  version?: string;
  machine?: string;
  timeoutMs?: number;
  /** Как часто слать статусы компьютеров; в проверках — 0, чтобы каждый обмен был полным */
  heartbeatMs?: number;
}

const DEFAULT_URL = 'https://tillo.onrender.com';
const BATCH = 200;
/** За один обмен — не больше стольких пачек: остальное уйдёт в следующий */
const MAX_BATCHES = 10;

class CloudError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

interface UploadResult {
  accepted?: string[];
  duplicates?: string[];
  rejected?: Array<{ extId: string; error: string }>;
}

export class Cloud {
  readonly url: string;
  private readonly fetch: typeof fetch;
  private readonly version: string;
  private readonly machine: string;
  private readonly timeoutMs: number;
  private readonly heartbeatMs: number;
  private timer: NodeJS.Timeout | null = null;
  private busy: Promise<CloudStatus> | null = null;
  private lastHeartbeat = 0;
  /** Статусы, которые сайт уже знает: изменились — сообщаем сразу, не дожидаясь минуты */
  private sentStatuses = '';
  /** Балансы гостей, которые сайт уже знает (номер гостя → баланс) */
  private readonly sentBalances = new Map<string, number>();
  private force = false;
  private lastError: string | null = null;
  private skew: number | null = null;

  constructor(
    private readonly db: Db,
    private readonly hall: Hall,
    opts: CloudOptions = {},
  ) {
    const url = new URL(opts.url ?? DEFAULT_URL);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    // Ключ приложения нельзя слать открытым каналом: в сети клуба его мог бы подслушать любой гость
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Адрес сайта должен начинаться с https://');
    this.url = url.origin;
    this.fetch = opts.fetch ?? fetch;
    this.version = (opts.version ?? '').slice(0, 40);
    this.machine = (opts.machine ?? '').slice(0, 100);
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.heartbeatMs = opts.heartbeatMs ?? 55_000;
  }

  /* ---------- Настройки связи в базе кассы ---------- */

  private get(key: string): string | null {
    return this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', `cloud.${key}`)?.value ?? null;
  }

  private set(key: string, value: string | null): void {
    if (value === null) this.db.run('DELETE FROM settings WHERE key = ?', `cloud.${key}`);
    else this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', `cloud.${key}`, value);
  }

  get linked(): boolean {
    return !!this.get('key');
  }

  status(): CloudStatus {
    const sessions = this.hall.uploadCounts();
    const topups = this.hall.guests.uploadCounts();
    const counts = { pending: sessions.pending + topups.pending, rejected: sessions.rejected + topups.rejected };
    const num = (v: string | null) => (v === null ? null : Number(v));
    return {
      linked: this.linked,
      revoked: this.get('revoked') === '1',
      url: this.url,
      app: this.get('app') ?? '',
      business: this.get('business') ?? '',
      pairedAt: num(this.get('pairedAt')),
      lastOkAt: num(this.get('lastOkAt')),
      lastError: this.lastError,
      pending: counts.pending,
      rejected: counts.rejected,
      clockSkewMs: this.skew,
    };
  }

  /* ---------- Запрос к сайту ---------- */

  private async call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, withKey = true): Promise<T> {
    const key = this.get('key');
    if (withKey && !key) throw new CloudError('NOT_LINKED', 'Касса не подключена к сайту');
    let res: Response;
    try {
      res = await this.fetch(`${this.url}/api/club-app${path}`, {
        method,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(withKey && key ? { 'X-App-Key': key } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new CloudError('NETWORK', 'Нет связи с сайтом');
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (!res.ok) {
      if (res.status === 401 && data.code === 'APP_REVOKED') {
        // Владелец отключил приложение на сайте: ключ больше не действует. Очередь остаётся в кассе
        this.set('key', null);
        this.set('revoked', '1');
        throw new CloudError('APP_REVOKED', 'Кассу отключили на сайте — подключите её заново новым кодом', 401);
      }
      throw new CloudError(data.code ?? 'ERROR', data.error ?? `Сайт ответил ошибкой ${res.status}`, res.status);
    }
    return data as T;
  }

  /* ---------- Подключение ---------- */

  /** Код из сайта (Настройки → «Точки» → «ПК-зал») меняется на постоянный ключ приложения */
  async pair(code: string): Promise<CloudStatus> {
    let out: { key: string; app: { name: string; businessName: string } };
    try {
      out = await this.call('POST', '/pair', { code, version: this.version, machine: this.machine }, false);
    } catch (err) {
      const e = err as CloudError;
      if (e.code === 'NETWORK') throw new HallError('CLOUD_DOWN', 'Нет связи с сайтом — проверьте интернет и попробуйте ещё раз');
      if (e.code === 'RATE_LIMIT') throw new HallError('RATE_LIMIT', 'Слишком много попыток — подождите 15 минут');
      // Своими словами: сайт называет себя «CRM», а кассиру это слово ничего не говорит
      throw new HallError('BAD_CODE', e.code === 'BAD_CODE' || e.status === 400 ? 'Код не подошёл или устарел — возьмите на сайте новый' : e.message);
    }
    this.db.tx(() => {
      this.set('key', out.key);
      this.set('app', out.app.name);
      this.set('business', out.app.businessName);
      this.set('pairedAt', String(this.hall.now()));
      this.set('revoked', null);
      this.set('pcsHash', null);
      this.set('lastOkAt', null);
    });
    this.lastHeartbeat = 0;
    this.sentStatuses = '';
    this.sentBalances.clear();
    this.lastError = null;
    return this.sync();
  }

  /** Забыть ключ на этой кассе. На сайте приложение остаётся в списке — отключить его там может владелец */
  unlink(): void {
    this.db.tx(() => {
      for (const k of ['key', 'app', 'business', 'pairedAt', 'revoked', 'pcsHash', 'lastOkAt']) this.set(k, null);
    });
    this.lastError = null;
    this.skew = null;
  }

  /* ---------- Обмен ---------- */

  /**
   * Один обмен с сайтом: компьютеры, статусы, очередь сессий. Не бросает: итог — в status().
   * force — спросить сайт, даже если отправлять нечего (кнопка «Отправить сейчас»): так сразу видно,
   * есть ли связь и не отключили ли кассу на сайте.
   */
  sync(force = false): Promise<CloudStatus> {
    if (force) this.force = true;
    this.busy ??= this.cycle().finally(() => {
      this.busy = null;
    });
    return this.busy;
  }

  private async cycle(): Promise<CloudStatus> {
    if (!this.linked) return this.status();
    try {
      await this.syncPcs();
      // Сначала пополнения, потом сессии: так сайт узнаёт гостя раньше, чем его сессию с баланса
      await this.uploadTopups();
      await this.uploadSessions();
      // Статусы и балансы «на сейчас» — последними: к этому времени сайт уже знает всех гостей из событий
      await this.heartbeat();
      this.set('lastOkAt', String(this.hall.now()));
      this.lastError = null;
    } catch (err) {
      this.lastError = err instanceof CloudError ? err.message : 'Ошибка обмена с сайтом';
      if (!(err instanceof CloudError)) console.error('[cloud]', err);
    }
    return this.status();
  }

  /** Список компьютеров целиком — только когда он изменился */
  private async syncPcs(): Promise<void> {
    const pcs = this.hall.snapshot().map((p) => ({ extId: p.extId, name: p.name, zone: p.zone }));
    const hash = createHash('sha256').update(JSON.stringify(pcs)).digest('hex');
    if (hash === this.get('pcsHash')) return;
    await this.call('PUT', '/pcs', { pcs });
    this.set('pcsHash', hash);
    // Статусы новых компьютеров сайт должен узнать сразу, а не через минуту
    this.lastHeartbeat = 0;
  }

  /** Касса на связи, статусы компьютеров, сверка часов: раз в минуту и сразу, как только статусы изменились */
  private async heartbeat(): Promise<void> {
    const now = Date.now();
    const pcs = this.hall.snapshot().map((p) => ({ extId: p.extId, status: p.status === 'paused' ? 'busy' : p.status }));
    const statuses = JSON.stringify(pcs);
    // Балансы, которые изменились: пока гость играет на деньги с баланса, событий нет — без этого сайт
    // показывал бы баланс, которого у гостя уже нет. За раз — до 500, остальные уйдут следующим обменом
    const guests = this.hall.guests.balances().filter((g) => this.sentBalances.get(g.extId) !== g.balance).slice(0, 500);
    const force = this.force;
    this.force = false;
    if (!force && statuses === this.sentStatuses && guests.length === 0 && now - this.lastHeartbeat < this.heartbeatMs) return;
    const out = await this.call<{ serverTime?: string }>('POST', '/heartbeat', { version: this.version || undefined, pcs, guests });
    this.lastHeartbeat = now;
    this.sentStatuses = statuses;
    for (const g of guests) this.sentBalances.set(g.extId, g.balance);
    const server = out.serverTime ? Date.parse(out.serverTime) : NaN;
    if (Number.isFinite(server)) this.skew = this.hall.now() - server;
  }

  private async uploadSessions(): Promise<void> {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const batch = this.hall.uploadQueue(BATCH);
      if (!batch.length) return;
      const out = await this.call<UploadResult>('POST', '/sessions', { sessions: batch });
      this.hall.markUploaded([...(out.accepted ?? []), ...(out.duplicates ?? [])]);
      for (const r of out.rejected ?? []) this.hall.markRejected(r.extId, r.error);
      // Сайт не сказал ничего ни про одну сессию из пачки — не крутимся на месте
      if (!(out.accepted?.length || out.duplicates?.length || out.rejected?.length)) return;
    }
  }

  /** Пополнения баланса и выдачи остатка — той же очередью, что и сессии */
  private async uploadTopups(): Promise<void> {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const batch = this.hall.guests.uploadQueue(BATCH);
      if (!batch.length) return;
      const out = await this.call<UploadResult>('POST', '/topups', { topups: batch });
      this.hall.guests.markUploaded([...(out.accepted ?? []), ...(out.duplicates ?? [])]);
      for (const r of out.rejected ?? []) this.hall.guests.markRejected(r.extId, r.error);
      if (!(out.accepted?.length || out.duplicates?.length || out.rejected?.length)) return;
    }
  }

  /**
   * Гости и балансы, как их помнит сайт: после переустановки кассы или потери базы.
   * Добавляются только те, кого в кассе нет; возвращает, сколько добавлено.
   */
  async restoreGuests(): Promise<number> {
    let out: { guests?: Array<{ extId: string; name: string; phone?: string; balance: number }> };
    try {
      out = await this.call('GET', '/guests');
    } catch (err) {
      const e = err as CloudError;
      throw new HallError(e.code === 'NETWORK' ? 'CLOUD_DOWN' : 'CLOUD', e.code === 'NOT_LINKED' ? 'Сначала подключите кассу к сайту' : e.message);
    }
    return this.hall.guests.importFromSite(out.guests ?? []);
  }

  /** Обмен по расписанию: раз в 15 секунд очередь, раз в минуту статусы */
  start(everyMs = 15_000): void {
    if (this.timer) return;
    void this.sync();
    this.timer = setInterval(() => void this.sync(), everyMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.busy?.catch(() => {});
  }
}
