import { createHash } from 'node:crypto';
import type { Db } from './db.js';
import { HallError, type Hall, type OnlineTopupView } from './hall.js';
import type { CloudStaff, Staff } from './staff.js';
import { CloudLive, type LiveAnswer, type SiteNews } from './cloud-live.js';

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
  /** Онлайн-оплата клуба (Click, Payme), как её сообщил сайт; null — ещё не знаем */
  online: { on: boolean; title: string; test: boolean } | null;
  /** Есть постоянное подключение: сайт узнаёт и сообщает новое сразу; нет — касса спрашивает сама */
  live: boolean;
}

interface SiteTopup {
  id: number;
  guestExtId: string;
  amount: number;
  status: string;
  payUrl: string;
  expiresAt: string | null;
  applied: boolean;
  test: boolean;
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
  /** Как часто спрашивать сайт о лимитах долга (по умолчанию раз в десять минут) */
  creditEveryMs?: number;
  /** Как часто спрашивать лицензию (по умолчанию раз в полчаса) */
  licenseEveryMs?: number;
  /** Держать постоянное подключение к сайту (глава 42); false — только обычные запросы */
  live?: boolean;
  /** Чем закрывать ключ приложения в базе; нет — как есть (проверки, живой зал) */
  sealer?: Sealer;
}

import { isSealed, type Sealer } from './secrets.js';

const DEFAULT_URL = 'https://tillo.onrender.com';
const BATCH = 200;
/** Как часто касса спрашивает сайт о лимитах долга по уровням доверия */
const CREDIT_EVERY_MS = 10 * 60_000;
/** Список оплаченных онлайн-пополнений, когда ничего не ждём, — раз в 5 минут (на случай пропущенной отметки) */
const TOPUPS_POLL_IDLE_MS = 5 * 60_000;
/** За один обмен — не больше стольких пачек: остальное уйдёт в следующий */
const MAX_BATCHES = 10;
/** Кассир у экрана ждёт вход: молчит сайт — пускаем по сохранённому входу, а не через полминуты */
const LOGIN_TIMEOUT_MS = 8_000;
/**
 * Есть постоянное подключение — о новом сайт скажет сам, и отметка «на связи» нужна реже (сайт считает кассу
 * пропавшей через 2 минуты), а о заявке, которую ждёт гость, спрашиваем только для страховки
 */
const LIVE_CALM = 1.6;
const LIVE_TOPUPS_POLL_MS = 60_000;

class CloudError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** После этого продолжать обмен незачем: связи нет или касса больше не подключена. Остальное — беда одной части */
const STOPS = new Set(['NETWORK', 'APP_REVOKED', 'NOT_LINKED', 'RELINKED']);

interface UploadResult {
  accepted?: string[];
  duplicates?: string[];
  rejected?: Array<{ extId: string; error: string }>;
}

const REVOKED = 'Кассу отключили на сайте — подключите её заново новым кодом';

export class Cloud {
  readonly url: string;
  private readonly fetch: typeof fetch;
  private readonly version: string;
  private readonly machine: string;
  private readonly timeoutMs: number;
  private readonly heartbeatMs: number;
  private readonly creditEveryMs: number;
  private readonly licenseEveryMs: number;
  private timer: NodeJS.Timeout | null = null;
  private busy: Promise<CloudStatus> | null = null;
  private lastHeartbeat = 0;
  private lastCredit = 0;
  private lastLicense = 0;
  /** Статусы, которые сайт уже знает: изменились — сообщаем сразу, не дожидаясь минуты */
  private sentStatuses = '';
  /** Балансы гостей, которые сайт уже знает (номер гостя → баланс) */
  private readonly sentBalances = new Map<string, number>();
  private force = false;
  /** Сайт отказал на постоянном подключении; обмен, который шёл в это время, мог о том и не узнать */
  private refused = false;
  private lastError: string | null = null;
  /** Первая беда идущего обмена: он из-за неё не прерывается, но кассир её видит */
  private trouble: string | null = null;
  /** Подключили заново или отключили — запросы прежнего подключения больше никому не нужны */
  private gone = new AbortController();
  private skew: number | null = null;
  private online: CloudStatus['online'] = null;
  /**
   * Сколько оплаченных онлайн-пополнений ждёт на сайте (из ответа на отметку «на связи»); null — сайт не сообщает
   * (старая версия) — тогда спрашиваем список каждый обмен, как раньше (учебник, глава 36)
   */
  private paidOnSite: number | null = null;
  private lastTopupsPoll = 0;
  /** Постоянное подключение: вызовы идут через него, пока оно есть; сайт сам говорит, что нового */
  private readonly live: CloudLive | null;
  private news: SiteNews | null = null;
  /** Когда спрашивали сайт об этой заявке — экран кассы спрашивает каждые несколько секунд */
  private readonly topupAsked = new Map<number, number>();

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
    this.creditEveryMs = opts.creditEveryMs ?? CREDIT_EVERY_MS;
    this.licenseEveryMs = opts.licenseEveryMs ?? 30 * 60_000;
    this.sealer = opts.sealer ?? null;
    this.live =
      opts.live === false
        ? null
        : new CloudLive({
            url: this.url,
            timeoutMs: this.timeoutMs,
            onNews: (news) => {
              // Несколько подряд — действует последняя; просьба перечитать лимиты не теряется
              this.news = { ...news, credit: news.credit || this.news?.credit };
              void this.sync();
            },
            // Отключили на сайте — обычный запрос узнаёт причину и забывает ключ; обрыв — подключаемся при следующем обмене
            onClose: (refused) => {
              if (!refused || !this.timer) return;
              this.refused = true;
              void this.sync(true);
            },
          });
    // Ключ, записанный до закрытия секретов, закрываем при первом запуске
    const raw = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', 'cloud.key')?.value;
    if (this.sealer && raw && !isSealed(raw)) this.set('key', raw);
  }

  private readonly sealer: Sealer | null;

  /* ---------- Настройки связи в базе кассы ---------- */

  private get(key: string): string | null {
    const v = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', `cloud.${key}`)?.value ?? null;
    // Ключ приложения лежит закрытым: без файла ключа (копия базы на другом компьютере) касса считается не подключённой к сайту
    if (key === 'key' && v) return isSealed(v) ? (this.sealer?.open(v) ?? null) : v;
    return v;
  }

  private set(key: string, value: string | null): void {
    if (key === 'key' && value && this.sealer) value = this.sealer.seal(value);
    if (value === null) this.db.run('DELETE FROM settings WHERE key = ?', `cloud.${key}`);
    else this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', `cloud.${key}`, value);
  }

  private staff: Staff | null = null;

  /** Сотрудники кассы: вход логином Tillo и список с сайта */
  attachStaff(staff: Staff): void {
    this.staff = staff;
  }

  /**
   * Проверить логин и пароль Tillo на сайте. Подошли — сотрудник появляется в кассе с сохранённым входом.
   * Ошибки: NETWORK — сайт недоступен (касса пробует сохранённый вход), BAD_CREDENTIALS, LOCKED, NOT_HALL_STAFF.
   */
  async staffLogin(login: string, password: string): Promise<void> {
    if (!this.staff) throw new CloudError('NO_STAFF', 'Вход логином Tillo в этой кассе выключен');
    const u = await this.call<CloudStaff>('POST', '/staff/login', { login, password }, true, Math.min(this.timeoutMs, LOGIN_TIMEOUT_MS));
    this.staff.saveCloud(u, password);
    this.set('staffHash', null);
  }

  get linked(): boolean {
    return !!this.get('key');
  }

  status(): CloudStatus {
    const sessions = this.hall.uploadCounts();
    const topups = this.hall.guests.uploadCounts();
    const bar = this.hall.bar.uploadCounts();
    const counts = { pending: sessions.pending + topups.pending + bar.pending, rejected: sessions.rejected + topups.rejected + bar.rejected };
    const num = (v: string | null) => (v === null ? null : Number(v));
    return {
      linked: this.linked,
      revoked: this.get('revoked') === '1',
      url: this.url,
      app: this.get('app') ?? '',
      business: this.get('business') ?? '',
      pairedAt: num(this.get('pairedAt')),
      lastOkAt: num(this.get('lastOkAt')),
      // «Отключена» и причина — вместе: в память причина попадает на мгновение позже, чем отметка в базу
      lastError: this.lastError ?? (this.get('revoked') === '1' ? REVOKED : null),
      pending: counts.pending,
      rejected: counts.rejected,
      clockSkewMs: this.skew,
      online: this.linked ? this.online : null,
      live: !!this.live?.ready,
    };
  }

  /* ---------- Запрос к сайту ---------- */

  private async call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, withKey = true, timeoutMs = this.timeoutMs): Promise<T> {
    const key = this.get('key');
    if (withKey && !key) throw new CloudError('NOT_LINKED', 'Касса не подключена к сайту');
    const { status, data } = (withKey && this.live?.ready ? await this.callLive(method, path, body, timeoutMs) : await this.callHttp(method, path, body, withKey ? key : null, timeoutMs)) as {
      status: number;
      data: { error?: string; code?: string };
    };
    // Пока ждали ответа, кассу подключили заново: ответ прежнего сайта новому подключению не указ
    if (withKey && this.get('key') !== key) throw new CloudError('RELINKED', 'Подключение к сайту сменилось');
    if (status < 200 || status >= 300) {
      if (status === 401 && data.code === 'APP_REVOKED') {
        // Владелец отключил приложение на сайте: ключ больше не действует. Очередь остаётся в кассе
        this.set('key', null);
        this.set('revoked', '1');
        this.live?.drop();
        throw new CloudError('APP_REVOKED', REVOKED, 401);
      }
      throw new CloudError(data.code ?? 'ERROR', data.error ?? `Сайт ответил ошибкой ${status}`, status);
    }
    return data as T;
  }

  /**
   * Через постоянное подключение. Оборвалось посреди вызова — «нет связи», а не повтор обычным запросом: дошёл ли он,
   * неизвестно (вторая ссылка на оплату гостю не нужна); очередь уйдёт следующим обменом, сайт повторы узнаёт по номеру.
   */
  private async callLive(method: string, path: string, body: unknown, timeoutMs: number): Promise<LiveAnswer> {
    const out = await this.live!.call(method, path, body, timeoutMs);
    if (!out) throw new CloudError('NETWORK', 'Нет связи с сайтом');
    return { status: out.status, data: out.data ?? {} };
  }

  private async callHttp(method: string, path: string, body: unknown, key: string | null, timeoutMs: number): Promise<LiveAnswer> {
    let res: Response;
    try {
      res = await this.fetch(`${this.url}/api/club-app${path}`, {
        method,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'X-App-Key': key } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), this.gone.signal]),
        // Ключ кассы — только нашему сайту, а не туда, куда он перенаправит
        redirect: 'error',
      });
    } catch {
      throw new CloudError('NETWORK', 'Нет связи с сайтом');
    }
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }

  /* ---------- Подключение ---------- */

  /** Код из сайта (Настройки → «ПК-зал») меняется на постоянный ключ приложения */
  async pair(code: string): Promise<CloudStatus> {
    let out: { key: string; app: { id?: number; name: string; businessName: string } };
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
      this.set('appId', String(out.app.id ?? ''));
      this.set('business', out.app.businessName);
      this.set('pairedAt', String(this.hall.now()));
      this.set('revoked', null);
      this.set('pcsHash', null);
      this.set('lastOkAt', null);
      // Новое подключение (возможно, к другому бизнесу): цены кассы — сайту заново, прайс сайта — с нуля
      this.set('pricesHash', null);
      this.set('pricesVersion', null);
      this.set('productsHash', null);
      this.set('staffHash', null);
      // Сотрудники прежнего подключения (может, другого бизнеса) входят заново через сайт
      this.staff?.dropCloud();
      this.hall.releaseSitePrices();
    });
    // Прежний обмен обрываем и дожидаемся: первый обмен нового подключения — свой, с начала
    this.hangUp();
    await this.busy?.catch(() => {});
    this.lastHeartbeat = 0;
    this.lastCredit = 0;
    this.lastLicense = 0;
    this.lastTopupsPoll = 0;
    this.paidOnSite = null;
    this.online = null;
    this.sentStatuses = '';
    this.sentBalances.clear();
    this.lastError = null;
    this.skew = null;
    this.licenseError = null;
    return this.sync();
  }

  /** Оборвать всё, что идёт с прежним ключом */
  private hangUp(): void {
    this.gone.abort();
    this.gone = new AbortController();
    this.live?.drop();
    this.news = null;
  }

  /**
   * Забыть ключ на этой кассе. На сайте приложение остаётся в списке — отключить его там может владелец.
   * Лицензия остаётся и доживает свою неделю (решение владельца 23.12): подключили обратно — касса и не заметит.
   */
  unlink(): void {
    this.db.tx(() => {
      for (const k of ['key', 'app', 'appId', 'business', 'pairedAt', 'revoked', 'pcsHash', 'lastOkAt', 'pricesVersion', 'pricesHash', 'productsHash', 'staffHash']) this.set(k, null);
      this.staff?.dropCloud();
      this.hall.releaseSitePrices();
    });
    this.hall.setBrand(null);
    this.hangUp();
    this.lastError = null;
    this.skew = null;
    this.licenseError = null;
    this.online = null;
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
      // Сайт сообщил новое, пока шёл обмен, — забираем сразу
      if ((this.news || this.refused) && this.linked) void this.sync(this.refused);
    });
    return this.busy;
  }

  /** Часть обмена: её беда не останавливает остальные — иначе одна заявка или прайс навсегда заперли бы очередь сессий */
  private async part(f: () => Promise<void>): Promise<void> {
    try {
      await f();
    } catch (err) {
      if (err instanceof CloudError && STOPS.has(err.code)) throw err;
      this.trouble ??= err instanceof CloudError || err instanceof HallError ? err.message : 'Ошибка обмена с сайтом';
      if (!(err instanceof CloudError)) console.error('[cloud]', err);
    }
  }

  private async cycle(): Promise<CloudStatus> {
    this.refused = false;
    if (!this.linked) return this.status();
    // Подключаемся только при обмене по расписанию (start): разовые вызовы в проверках обходятся запросами
    if (this.timer) this.live?.keep(this.get('key')!);
    try {
      this.trouble = null;
      const news = this.news;
      this.news = null;
      if (news) await this.applyNews(news, Date.now());
      await this.part(() => this.syncPcs());
      // Оплаченные онлайн-пополнения — на баланс; затем пополнения на сайт, потом сессии:
      // так сайт узнаёт гостя раньше, чем его сессию с баланса
      await this.part(() => this.pullOnlineTopups());
      await this.part(() => this.uploadTopups());
      await this.part(() => this.uploadSessions());
      await this.part(() => this.uploadBarSales());
      await this.part(() => this.uploadShifts());
      // Статусы и балансы «на сейчас» — последними: к этому времени сайт уже знает всех гостей из событий
      await this.part(() => this.heartbeat());
      if (!this.trouble) this.set('lastOkAt', String(this.hall.now()));
      this.lastError = this.trouble;
    } catch (err) {
      // Сюда доходит только то, после чего продолжать незачем
      if ((err as CloudError).code !== 'RELINKED') this.lastError = (err as CloudError).message;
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
    if (!force && statuses === this.sentStatuses && guests.length === 0 && now - this.lastHeartbeat < this.heartbeatMs * (this.live?.ready ? LIVE_CALM : 1)) return;
    // Цены кассы — когда изменились: владелец на сайте может взять их за основу своего прайса
    const local = { tariffs: this.hall.listTariffs().slice(0, 30), packages: this.hall.listPackages().slice(0, 50).map(({ id: _id, ...p }) => p) };
    const pricesHash = createHash('sha256').update(JSON.stringify(local)).digest('hex');
    const prices = pricesHash === this.get('pricesHash') ? undefined : local;
    const out = await this.call<SiteNews & { serverTime?: string }>('POST', '/heartbeat', { version: this.version || undefined, pcs, guests, prices });
    if (prices) this.set('pricesHash', pricesHash);
    await this.applyNews(out, now);
    await this.pullLicense(now);
    this.lastHeartbeat = now;
    this.sentStatuses = statuses;
    for (const g of guests) this.sentBalances.set(g.extId, g.balance);
    const server = out.serverTime ? Date.parse(out.serverTime) : NaN;
    if (Number.isFinite(server)) this.skew = this.hall.now() - server;
  }

  /** Метки сайта (из ответа на отметку или по постоянному подключению) → забрать то, что поменялось */
  private async applyNews(n: SiteNews, now: number): Promise<void> {
    if (n.online) this.online = { on: !!n.online.on, title: n.online.title ?? '', test: !!n.online.test };
    if (typeof n.onlineTopupsPaid === 'number') this.paidOnSite = n.onlineTopupsPaid;
    if (n.credit) this.lastCredit = 0;
    await this.part(() => this.pullPrices(n.pricesVersion ?? 0));
    await this.part(() => this.pullProducts(n.productsHash));
    await this.part(() => this.pullStaff(n.staffHash));
    await this.part(() => this.pullBrand(n.brand));
    await this.pullCredit(now);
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

  /** Продажи бара — той же очередью; сайт списывает склад и считает выручку */
  private async uploadBarSales(): Promise<void> {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const batch = this.hall.bar.uploadQueue(BATCH);
      if (!batch.length) return;
      const out = await this.call<UploadResult>('POST', '/bar-sales', { sales: batch });
      this.hall.bar.markUploaded([...(out.accepted ?? []), ...(out.duplicates ?? [])]);
      for (const r of out.rejected ?? []) this.hall.bar.markRejected(r.extId, r.error);
      if (!(out.accepted?.length || out.duplicates?.length || out.rejected?.length)) return;
    }
  }

  /**
   * Лицензия кассы: раз в полчаса. Сервер без ключа подписи (configured: false) лицензий не выдаёт — касса работает как раньше.
   * Лицензия с неверной подписью не принимается; ошибка сети ничего не ломает — действует последняя полученная.
   */
  private async pullLicense(now: number): Promise<void> {
    if (!this.hall.license.enabled || now - this.lastLicense < this.licenseEveryMs) return;
    try {
      const out = await this.call<{ configured: boolean; payload?: string; signature?: string }>('GET', `/license?machine=${encodeURIComponent(this.machine)}`);
      this.lastLicense = now;
      // Сайт лицензий не выдаёт — прежняя (от другого сайта) не должна однажды запереть кассу
      if (!out.configured) this.hall.license.clear();
      if (out.configured && out.payload && out.signature) this.hall.license.apply(out.payload, out.signature, Number(this.get('appId')) || null);
      this.licenseError = null;
    } catch (err) {
      // Сеть недоступна или лицензия не принята — последняя принятая остаётся; причину видно в состоянии лицензии
      if (err instanceof HallError) this.licenseError = err.message;
    }
  }

  /** Почему последняя лицензия не принята (подпись, чужое приложение); null — всё хорошо */
  licenseError: string | null = null;

  /**
   * Лимиты долга по уровню доверия клиента: раз в десять минут (и после подключения). Старый сайт без этого адреса или ошибка
   * сети постоплату не ломают — действуют прежние лимиты.
   */
  private async pullCredit(now: number): Promise<void> {
    if (now - this.lastCredit < this.creditEveryMs) return;
    try {
      const out = await this.call<{ guests?: Array<{ extId: string; level: string; limit: number }> }>('GET', '/credit');
      this.hall.guests.applyCloudCredit(out.guests ?? []);
      this.lastCredit = now;
    } catch {
      // Попробуем при следующем обмене
    }
  }

  /** Каталог бара изменился на сайте (или ушли продажи) — забираем товары, цены и остатки */
  private async pullProducts(hash: string | undefined): Promise<void> {
    if (!hash || hash === this.get('productsHash')) return;
    const out = await this.call<{ products: Array<{ id: number; name: string; price: number; category: string; trackStock: boolean; stock: number }> }>('GET', '/products');
    this.hall.bar.applyCatalog(out.products ?? []);
    this.set('productsHash', hash);
  }

  /** Список сотрудников на сайте изменился — кого отключили или кто сменил пароль, касса больше не пускает */
  private async pullStaff(hash: string | undefined): Promise<void> {
    if (!this.staff || !hash || hash === this.get('staffHash')) return;
    const out = await this.call<{ staff: CloudStaff[] }>('GET', '/staff');
    this.staff.applyCloudList(out.staff ?? []);
    this.set('staffHash', hash);
  }

  /** Фирменный стиль на сайте сменили, подключили или отключили — экраны компьютеров перекрашиваются */
  private async pullBrand(mark: string | undefined): Promise<void> {
    if (mark === undefined || mark === this.hall.brandMark) return;
    if (!mark) return this.hall.setBrand(null);
    const out = await this.call<{ mark: string; brand: { accent: string; logo: { hash: string; data: string } | null } | null }>('GET', '/brand');
    this.hall.setBrand(out.brand && { mark: out.mark, ...out.brand });
  }

  /** Прайс на сайте новее того, что в кассе, — забираем и применяем целиком */
  private async pullPrices(version: number): Promise<void> {
    if (!version || version <= Number(this.get('pricesVersion') ?? 0)) return;
    const p = await this.call<{ version: number; tariffs: Array<{ zone: string; hourlyRate: number; bands: Array<{ from: number; to: number; hourlyRate: number; days?: number[] }> }>; packages: Array<{ key: string; name: string; zone: string; minutes: number | null; untilMinute: number | null; price: number; saleFrom: number | null; saleTo: number | null }> }>('GET', '/prices');
    try {
      this.hall.applySitePrices(p);
    } catch (err) {
      // Касса не приняла прайс — действующие цены остаются, причина видна в кассе
      throw new CloudError('BAD_PRICES', `Цены с сайта не применились: ${err instanceof HallError ? err.message : 'ошибка'}`);
    }
    this.set('pricesVersion', String(p.version));
    // Цены кассы изменились — следующий обмен сообщит их сайту
    this.set('pricesHash', null);
  }

  /** Сданные смены — после сессий: владелец видит на сайте, кто сдал кассу и сошлась ли она */
  private async uploadShifts(): Promise<void> {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const batch = this.hall.shiftUploadQueue(50);
      if (!batch.length) return;
      const out = await this.call<UploadResult>('POST', '/shifts', { shifts: batch });
      this.hall.markShiftsUploaded([...(out.accepted ?? []), ...(out.duplicates ?? [])]);
      for (const r of out.rejected ?? []) this.hall.markShiftRejected(r.extId, r.error);
      if (!(out.accepted?.length || out.duplicates?.length || out.rejected?.length)) return;
    }
  }

  /* ---------- Онлайн-пополнение баланса ---------- */

  private siteError(err: unknown): never {
    const e = err as CloudError;
    if (e.code === 'NETWORK') throw new HallError('CLOUD_DOWN', 'Нет связи с сайтом — онлайн-оплата сейчас недоступна');
    if (e.code === 'NOT_LINKED') throw new HallError('NO_CLOUD', 'Касса не подключена к сайту — онлайн-оплата недоступна');
    if (e.code === 'ONLINE_OFF') throw new HallError('ONLINE_OFF', 'Онлайн-оплата клуба не подключена — владелец включает её на сайте: Настройки → «Оплата и чеки»');
    throw new HallError(e.code || 'CLOUD', e.message);
  }

  /** Ссылка на оплату для гостя: он платит по QR в приложении банка, деньги приходят на счёт клуба */
  async createOnlineTopup(guestId: number, amount: number, operator: string): Promise<OnlineTopupView> {
    const guest = this.hall.guests.get(guestId);
    if (!guest.active) throw new HallError('GUEST_OFF', `Аккаунт гостя «${guest.name}» закрыт`);
    let t: SiteTopup;
    try {
      t = await this.call<SiteTopup>('POST', '/online-topups', { guestExtId: guest.extId, guestName: guest.name, amount });
    } catch (err) {
      this.siteError(err);
    }
    this.hall.saveOnlineTopup({ id: t.id, guestId, amount: t.amount, payUrl: t.payUrl, status: t.status, test: t.test, expiresAt: t.expiresAt ? Date.parse(t.expiresAt) : null, createdBy: operator });
    this.hall.note('guest.online.link', operator, { guest: guest.name, amount });
    return this.hall.onlineTopup(t.id);
  }

  /** Спросить сайт о заявке сейчас (касса показывает QR и ждёт): оплачено — сразу на баланс */
  async checkOnlineTopup(id: number): Promise<OnlineTopupView> {
    const local = this.hall.onlineTopup(id);
    if (local.applied || local.status !== 'pending') return local;
    // Об оплате сайт скажет сам, и касса сразу зачислит; спрашиваем изредка — вдруг сообщение потерялось
    const asked = this.topupAsked.get(id) ?? 0;
    if (this.live?.ready && Date.now() - asked < 15_000) return local;
    if (this.topupAsked.size > 200) this.topupAsked.clear();
    this.topupAsked.set(id, Date.now());
    try {
      const t = await this.call<SiteTopup>('GET', `/online-topups/${id}`);
      await this.settle(t);
    } catch (err) {
      // Нет связи — показываем то, что знаем; оплату зачислит следующий обмен
      if ((err as CloudError).code !== 'NETWORK') this.siteError(err);
    }
    return this.hall.onlineTopup(id);
  }

  /** Состояние заявки с сайта → касса; оплачено и зачислено — сообщаем сайту, чтобы не присылал снова */
  private async settle(t: SiteTopup): Promise<void> {
    let local: OnlineTopupView | null = null;
    try {
      local = this.hall.onlineTopup(t.id);
    } catch {
      // Заявку создавали не с этой кассы (переустановка): зачисляем по гостю, если он есть
      const guest = this.hall.guests.byExtId(t.guestExtId);
      if (!guest) return;
      this.hall.saveOnlineTopup({ id: t.id, guestId: guest.id, amount: t.amount, payUrl: t.payUrl, status: 'pending', test: t.test, expiresAt: t.expiresAt ? Date.parse(t.expiresAt) : null, createdBy: '' });
    }
    if (local?.applied && t.status === 'paid' && !t.applied) {
      await this.call('POST', `/online-topups/${t.id}/applied`, {});
      return;
    }
    this.hall.updateOnlineTopup(t.id, t.status);
    if (t.status === 'paid' && !t.applied) await this.call('POST', `/online-topups/${t.id}/applied`, {});
  }

  /** Каждый обмен: оплаченные, но не зачисленные пополнения — на баланс */
  private async pullOnlineTopups(): Promise<void> {
    // Список оплаченных — только когда он может быть не пуст: касса сама ждёт оплату (гость открыл QR), сайт сказал
    // «есть оплаченные» или сайт об этом не сообщает; иначе раз в 5 минут на всякий случай. Без этого касса спрашивала
    // каждые 15 секунд, и это была большая часть её запросов к сайту в спокойное время
    const waiting = this.hall.waitingOnlineTopups().length > 0;
    const every = !waiting ? TOPUPS_POLL_IDLE_MS : this.live?.ready ? LIVE_TOPUPS_POLL_MS : 0;
    const due = this.paidOnSite === null || this.paidOnSite > 0 || Date.now() - this.lastTopupsPoll >= every;
    if (!due) return;
    this.lastTopupsPoll = Date.now();
    const out = await this.call<{ topups?: SiteTopup[] }>('GET', '/online-topups');
    // Всё оплаченное забрали — до следующей отметки «на связи» ждать нечего
    if (this.paidOnSite !== null) this.paidOnSite = 0;
    for (const t of out.topups ?? []) await this.part(() => this.settle(t));
    // Заявки, которые ждут оплату: истёк срок — сайт скажет «expired», касса перестанет их ждать
    for (const id of this.hall.waitingOnlineTopups().slice(0, 20)) {
      const local = this.hall.onlineTopup(id);
      if (local.expiresAt !== null && local.expiresAt > this.hall.now()) continue;
      await this.part(async () => {
        try {
          await this.settle(await this.call<SiteTopup>('GET', `/online-topups/${id}`));
        } catch (err) {
          // Сайт такой заявки не знает (её создавал прежний бизнес) — ждать по ней нечего
          if ((err as CloudError).status !== 404) throw err;
          this.hall.updateOnlineTopup(id, 'expired');
        }
      });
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
    this.timer = setInterval(() => void this.sync(), everyMs);
    this.timer.unref();
    void this.sync();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.news = null;
    this.live?.drop();
    await this.busy?.catch(() => {});
  }
}
