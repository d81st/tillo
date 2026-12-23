import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { HallError, guard } from './errors.js';
import type { Hall, PcLink } from './hall.js';
import { CLOSE, PROTOCOL_VERSION, SHOT_MAX, fromPcSchema, type FromPc, type NetKind, type PcState, type Sensors, type ToPc } from './protocol.js';

/**
 * Связь сервера зала с программами на игровых компьютерах: WebSocket в локальной сети клуба.
 * Компьютер подключается сам и держит соединение; касса шлёт ему желаемое состояние и ждёт подтверждения.
 * Пропал ответ на «пинг» — компьютер считается не на связи, и посадить за него гостя нельзя.
 */

export interface AgentHubOptions {
  /** Сколько ждать подтверждения от компьютера */
  ackTimeoutMs?: number;
  /** Как часто проверять, что компьютер на связи */
  pingMs?: number;
  /** Сколько ждать первого сообщения (код или ключ) после подключения */
  helloTimeoutMs?: number;
  /** Сколько ждать снимок экрана */
  shotTimeoutMs?: number;
}

interface Conn {
  ws: WebSocket;
  pcId: number;
  /** Имя компьютера в Windows: по нему видно, что с тем же ключом пришёл другой */
  machine: string;
  /** Последнее отправленное состояние, которое компьютер ещё не подтвердил */
  unconfirmed?: { id: number; at: number };
  alive: boolean;
  /** Что компьютер сообщил о себе последний раз */
  reported: { locked: boolean; sessionId: string | null; at: number; sound?: { muted: boolean; volume: number } | null; update?: { state: 'staged' | 'failed' | 'current'; version: string; error?: string | null } | null; sensors?: Sensors } | null;
  /** Когда от компьютера последний раз что-то пришло (сообщение или ответ на пинг) */
  lastSeen: number;
  /** Наигранное без лимита, которое компьютер уже показывает: сессия, минуты, сумма */
  spent?: string;
  /** Через что на связи (сообщает сама программа); null — старая версия программы */
  net: NetKind | null;
  /** Игры: какие из списка установлены и что компьютер нашёл сам; null — ещё не присылал (или старая версия) */
  /** Что компьютер закрыл недавно (запуск только из списка): путь → название, сколько раз, когда последний */
  blocked?: Map<string, { name: string; path: string; count: number; at: number }>;
  games?: { installed: number[]; found: Array<{ kind: 'steam' | 'epic' | 'exe'; launch: string; name: string; args: string }>; at: number } | null;
}

const MAX_PAIR_TRIES = 5;
/** Неверные коды подключения со всех соединений: шесть цифр нельзя перебирать, переподключаясь после каждых пяти попыток */
const PAIR_FAILS_WINDOW_MS = 10 * 60_000;
const PAIR_FAILS_MAX = 15;
const PAIR_LOCK_MS = 5 * 60_000;
const MAX_BAD_MESSAGES = 3;
/** Windows выключается не мгновенно: ждёт программы, ставит обновления */
const POWER_WINDOW_MS = 5 * 60_000;

export class AgentHub implements PcLink {
  private readonly wss: WebSocketServer;
  private readonly conns = new Map<number, Conn>();
  /** Чего ждём и от какого компьютера: за другого ответить нельзя */
  private readonly pending = new Map<number, { pcId: number; done: (ok: boolean) => void }>();
  private readonly shots = new Map<number, { pcId: number; done: (m: Extract<FromPc, { t: 'shot' }>) => void }>();
  private seq = 0;
  /** Компьютер пропал со связи: когда от него последний раз что-то приходило */
  private readonly lost = new Map<number, number>();

  /**
   * Запомнить, что компьютер пропал. Момент — последний сигнал от него, но не раньше чем за 15 секунд до того,
   * как касса это заметила (пинг каждые 5 секунд): иначе пауза «с момента пропажи» могла бы уйти далеко назад
   * и подарить гостю время
   */
  private markLost(c: Conn): void {
    this.lost.set(c.pcId, Math.max(c.lastSeen, this.hall.now() - 15_000));
    const powered = this.hall.now() - (this.powered.get(c.pcId) ?? -Infinity) < POWER_WINDOW_MS;
    this.powered.delete(c.pcId);
    this.hall.linkLost(c.pcId, this.lost.get(c.pcId)!, powered);
  }
  /** Когда компьютер выключили или перезагрузили из кассы: пропажа сразу после этого — не обрыв */
  private readonly powered = new Map<number, number>();
  /** Когда были неверные коды подключения (по всей кассе) и до какого времени приём кодов закрыт */
  private pairFails: number[] = [];
  private pairLockedUntil = 0;
  /** Не приняли по Wi-Fi (Wi-Fi в кассе выключен) — до следующего удачного подключения */
  private readonly refusedWifi = new Set<number>();

  private static readonly WIFI_OFF = 'Компьютер подключён по Wi-Fi — подключите сетевой кабель. Разрешить Wi-Fi может администратор: в кассе Настройки → «Сеть зала»';
  private server: Server | null = null;
  private timer: NodeJS.Timeout | null = null;
  /**
   * Онлайн-пополнение с экрана компьютера: задаёт тот, у кого есть связь с сайтом (main.ts). Нет — гостю
   * отвечают, что онлайн-оплата недоступна
   */
  onTopup: ((guestId: number, amount: number) => Promise<{ payUrl: string; amount: number; expiresAt: number | null }>) | null = null;
  private readonly ackTimeoutMs: number;
  private readonly pingMs: number;
  private readonly helloTimeoutMs: number;
  private readonly shotTimeoutMs: number;

  constructor(
    private readonly hall: Hall,
    opts: AgentHubOptions = {},
  ) {
    this.ackTimeoutMs = opts.ackTimeoutMs ?? 3000;
    this.pingMs = opts.pingMs ?? 5000;
    this.helloTimeoutMs = opts.helloTimeoutMs ?? 10_000;
    this.shotTimeoutMs = opts.shotTimeoutMs ?? 10_000;
    // Сообщения короткие, кроме снимка экрана; большой пакет до ключа — чужая программа в сети (проверка ниже)
    this.wss = new WebSocketServer({ noServer: true, maxPayload: SHOT_MAX + 4096 });
    this.wss.on('connection', (ws) => this.onConnection(ws));
    hall.attach(this);
  }

  /** Слушать адрес /agent на своём порту. Порт 0 — любой свободный (для проверок) */
  listen(port: number, host = '0.0.0.0'): Promise<number> {
    const server = createServer((_req, res) => {
      res.writeHead(404).end();
    });
    this.attachTo(server);
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve((server.address() as AddressInfo).port));
    });
  }

  /** Принимать подключения компьютеров на уже работающем сервере (у кассы один порт на экран и на компьютеры) */
  attachTo(server: Server, path = '/agent'): void {
    this.server = server;
    server.on('upgrade', (req, socket, head) => {
      if ((req.url ?? '').split('?')[0] !== path) {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
    });
    this.timer = setInterval(() => this.heartbeat(), this.pingMs);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    for (const c of this.conns.values()) c.ws.terminate();
    this.conns.clear();
    for (const p of this.pending.values()) p.done(false);
    this.pending.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    const server = this.server;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /* ============================== PcLink ============================== */

  isOnline(pcId: number): boolean {
    return this.conns.has(pcId);
  }

  push(pcId: number, state: PcState): Promise<boolean> {
    const id = ++this.seq;
    const c = this.conns.get(pcId);
    if (c) c.unconfirmed = { id, at: Date.now() };
    return this.request(pcId, id, { t: 'state', id, serverTime: this.hall.now(), state });
  }

  netOf(pcId: number): NetKind | null {
    return this.conns.get(pcId)?.net ?? null;
  }

  wifiRefused(pcId: number): boolean {
    return this.refusedWifi.has(pcId);
  }

  /** С какого момента компьютера нет на связи; null — на связи или с запуска кассы ни разу не подключался */
  lostAt(pcId: number): number | null {
    return this.conns.has(pcId) ? null : (this.lost.get(pcId) ?? null);
  }

  drop(pcId: number): void {
    const c = this.conns.get(pcId);
    if (!c) return;
    this.conns.delete(pcId);
    c.ws.close(CLOSE.REVOKED, 'revoked');
  }

  /** Сообщение администратора на экран компьютера */
  sendMessage(pcId: number, text: string): Promise<boolean> {
    const id = ++this.seq;
    return this.request(pcId, id, { t: 'message', id, text: text.slice(0, 300) });
  }

  /** Что компьютер сообщил об играх: установленные из списка и найденные сам; null — не на связи или не присылал */
  gamesOf(pcId: number): Conn['games'] {
    return this.conns.get(pcId)?.games ?? null;
  }

  /** Что компьютер закрыл недавно (запуск только из списка) */
  blockedOn(pcId: number): Array<{ name: string; path: string; count: number; at: number }> {
    return [...(this.conns.get(pcId)?.blocked?.values() ?? [])];
  }

  /** Громкость на компьютере 0–100 */
  volume(pcId: number, level: number): Promise<boolean> {
    const id = ++this.seq;
    return this.request(pcId, id, { t: 'volume', id, level: Math.max(0, Math.min(100, Math.round(level))) });
  }

  /** Перезагрузить или выключить компьютер */
  power(pcId: number, action: 'reboot' | 'shutdown'): Promise<boolean> {
    const id = ++this.seq;
    this.powered.set(pcId, this.hall.now());
    return this.request(pcId, id, { t: 'power', id, action });
  }

  /**
   * Снимок экрана компьютера (Настройки → Клуб → «Снимок экрана ПК»). Выключено, не на связи, не ответил —
   * понятная ошибка для экрана кассы
   */
  async screenshot(pcId: number): Promise<{ mime: string; data: string; width: number | null; height: number | null; at: number }> {
    if (!this.hall.screenshotsAllowed) throw new HallError('SHOTS_OFF', 'Снимки экрана выключены. Включить: Настройки → Клуб → «Снимок экрана ПК»');
    const c = this.conns.get(pcId);
    if (!c) throw new HallError('OFFLINE', 'Компьютер не на связи');
    const id = ++this.seq;
    const reply = await new Promise<Extract<FromPc, { t: 'shot' }> | null>((resolve) => {
      const timeout = setTimeout(() => {
        this.shots.delete(id);
        resolve(null);
      }, this.shotTimeoutMs);
      const done = (m: Extract<FromPc, { t: 'shot' }>) => {
        clearTimeout(timeout);
        this.shots.delete(id);
        resolve(m);
      };
      this.shots.set(id, { pcId, done });
      this.send(c.ws, { t: 'shot', id });
    });
    if (!reply) throw new HallError('SHOT_TIMEOUT', 'Компьютер не прислал снимок. Возможно, на нём старая версия программы — обновите её');
    if (!reply.ok || !reply.data || !reply.mime) throw new HallError('SHOT_FAILED', reply.error ?? 'Компьютер не смог сделать снимок');
    return { mime: reply.mime, data: reply.data, width: reply.width ?? null, height: reply.height ?? null, at: this.hall.now() };
  }

  /** Что компьютер сообщил о себе последний раз: расходится с желаемым — касса видит это на карте зала */
  reported(pcId: number): Conn['reported'] {
    return this.conns.get(pcId)?.reported ?? null;
  }

  /* ============================== Внутреннее ============================== */

  private request(pcId: number, id: number, msg: ToPc): Promise<boolean> {
    const c = this.conns.get(pcId);
    if (!c) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        resolve(false);
      }, this.ackTimeoutMs);
      const done = (ok: boolean) => {
        clearTimeout(timeout);
        this.pending.delete(id);
        resolve(ok);
      };
      this.pending.set(id, { pcId, done });
      this.send(c.ws, msg);
    });
  }

  private send(ws: WebSocket, msg: ToPc): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  private onConnection(ws: WebSocket): void {
    let conn: Conn | null = null;
    let pairTries = 0;
    let bad = 0;
    const helloTimer = setTimeout(() => {
      if (!conn) ws.close(CLOSE.REJECTED, 'no hello');
    }, this.helloTimeoutMs);

    let net: NetKind | null = null;
    let machine = '';
    const welcome = (pcId: number) => {
      // Тот же компьютер подключился ещё раз (перезапуск программы) — старое соединение закрываем
      const old = this.conns.get(pcId);
      if (old && old.ws !== ws) old.ws.close(CLOSE.REPLACED, 'replaced');
      conn = { ws, pcId, machine, alive: true, reported: null, lastSeen: this.hall.now(), net };
      this.conns.set(pcId, conn);
      this.lost.delete(pcId);
      this.powered.delete(pcId);
      this.hall.links.back(pcId);
      this.refusedWifi.delete(pcId);
      clearTimeout(helloTimer);
      this.send(ws, { t: 'welcome', protocol: PROTOCOL_VERSION, serverTime: this.hall.now(), state: this.hall.stateFor(pcId), hallId: this.hall.hallId });
    };

    ws.on('pong', () => {
      if (conn) {
        conn.alive = true;
        conn.lastSeen = this.hall.now();
      }
    });

    const onMessage = (raw: RawData, isBinary: boolean) => {
      // Большой пакет — только снимок экрана от компьютера, который уже назвал себя
      const size = Array.isArray(raw) ? raw.reduce((n, b) => n + b.length, 0) : (raw as Buffer | ArrayBuffer).byteLength;
      if (isBinary || (!conn && size > 16 * 1024)) {
        ws.close(CLOSE.REJECTED, 'too big');
        return;
      }
      let parsed;
      try {
        parsed = fromPcSchema.safeParse(JSON.parse(String(raw)));
      } catch {
        parsed = null;
      }
      if (!parsed?.success) {
        this.send(ws, { t: 'error', code: 'BAD_MESSAGE', message: 'Непонятное сообщение' });
        if (++bad >= MAX_BAD_MESSAGES) ws.close(CLOSE.REJECTED, 'bad messages');
        return;
      }
      const m = parsed.data;
      // По Wi-Fi — только если администратор разрешил (Настройки → «Сеть зала»). Код при этом не тратится
      if ((m.t === 'pair' || m.t === 'hello') && !conn) {
        net = m.net ?? null;
        machine = m.machine;
      }
      const wifiBlocked = net === 'wifi' && !this.hall.wifiAllowed;
      if (m.t === 'pair') {
        if (conn) return;
        if (wifiBlocked) {
          this.send(ws, { t: 'error', code: 'WIFI_OFF', message: AgentHub.WIFI_OFF });
          ws.close(CLOSE.REJECTED, 'wifi');
          return;
        }
        const now = this.hall.now();
        if (now < this.pairLockedUntil) {
          this.send(ws, { t: 'error', code: 'BAD_CODE', message: 'Слишком много неверных кодов — приём кодов закрыт на несколько минут. Попробуйте позже' });
          ws.close(CLOSE.REJECTED, 'pair locked');
          return;
        }
        const claimed = this.hall.claimPairCode(m.code, m.machine, m.version);
        if (!claimed) {
          this.send(ws, { t: 'error', code: 'BAD_CODE', message: 'Код не подошёл или устарел — возьмите в кассе новый' });
          // Шесть цифр можно перебрать — после нескольких неудач соединение закрывается, а при потоке неверных кодов
          // со всей сети приём кодов закрывается для всех на несколько минут
          this.pairFails = this.pairFails.filter((t) => now - t < PAIR_FAILS_WINDOW_MS);
          this.pairFails.push(now);
          if (this.pairFails.length >= PAIR_FAILS_MAX) {
            this.pairLockedUntil = now + PAIR_LOCK_MS;
            this.pairFails = [];
            this.hall.logSecurity('pc.pair_flood', { fails: PAIR_FAILS_MAX, minutes: PAIR_LOCK_MS / 60_000 });
          }
          if (++pairTries >= MAX_PAIR_TRIES) ws.close(CLOSE.REJECTED, 'too many codes');
          return;
        }
        this.send(ws, { t: 'paired', key: claimed.key, pcName: claimed.name });
        welcome(claimed.pcId);
        return;
      }
      if (m.t === 'hello') {
        if (conn) return;
        const pc = this.hall.pcByKey(m.key);
        if (!pc) {
          this.send(ws, { t: 'error', code: 'BAD_KEY', message: 'Компьютер отключён от кассы — подключите его заново кодом' });
          ws.close(CLOSE.REVOKED, 'bad key');
          return;
        }
        if (wifiBlocked) {
          this.refusedWifi.add(pc.id);
          this.send(ws, { t: 'error', code: 'WIFI_OFF', message: AgentHub.WIFI_OFF });
          ws.close(CLOSE.REJECTED, 'wifi');
          return;
        }
        // Диск склонировали вместе с программой: два компьютера с одним ключом показывали бы одну и ту же сессию
        const other = this.conns.get(pc.id)?.machine;
        if (other && m.machine && other !== m.machine) {
          this.hall.noteClone(pc.id, m.machine);
          this.send(ws, { t: 'error', code: 'BAD_KEY', message: `Этот ключ уже занят: «${pc.name}» сейчас на связи. Похоже, диск скопирован с него — подключите этот компьютер своим кодом` });
          ws.close(CLOSE.REVOKED, 'clone');
          return;
        }
        this.hall.pcByKey(m.key, m.machine, m.version);
        welcome(pc.id);
        return;
      }
      // Дальше — только от компьютера, который назвал себя
      if (!conn) {
        this.send(ws, { t: 'error', code: 'NO_HELLO', message: 'Сначала код или ключ' });
        return;
      }
      conn.alive = true;
      conn.lastSeen = this.hall.now();
      if (m.t === 'call') this.hall.callAdmin(conn.pcId);
      else if (m.t === 'status') {
        // Показания приходят раз в минуту, статус — чаще: последние показания остаются
        conn.reported = { locked: m.locked, sessionId: m.sessionId, at: this.hall.now(), sound: m.sound, update: m.update, sensors: m.sensors ?? conn.reported?.sensors };
        if (m.hardware) this.hall.noteHardware(conn.pcId, m.hardware);
      }
      else if (m.t === 'ack') {
        if (m.ok && conn.unconfirmed?.id === m.id) conn.unconfirmed = undefined;
        const wait = this.pending.get(m.id);
        if (wait?.pcId === conn.pcId) wait.done(m.ok);
      } else if (m.t === 'shot') {
        const wait = this.shots.get(m.id);
        if (wait?.pcId === conn.pcId) wait.done(m);
      }
      else if (m.t === 'games') conn.games = { installed: m.installed, found: m.found, at: this.hall.now() };
      else if (m.t === 'blocked') {
        conn.blocked ??= new Map();
        const key = m.path.toLowerCase();
        const cur = conn.blocked.get(key);
        const now = this.hall.now();
        // В журнал — не чаще раза в минуту на программу и компьютер: гость может жать много раз подряд
        if (!cur || now - cur.at > 60_000) this.hall.noteBlocked(conn.pcId, m.name, m.path);
        conn.blocked.set(key, { name: m.name, path: m.path, count: (cur?.count ?? 0) + 1, at: now });
        if (conn.blocked.size > 50) conn.blocked.delete(conn.blocked.keys().next().value!);
      } else if (m.t === 'launch') {
        // Время запуска — от компьютера (запуски без связи приходят позже), но не из будущего и не старше недели
        const now = this.hall.now();
        const at = m.at !== undefined && m.at <= now + 60_000 && m.at >= now - 7 * 86_400_000 ? Math.min(m.at, now) : now;
        this.hall.games.recordLaunch(m.gameId, conn.pcId, at);
      }
      else if (m.t === 'topup') {
        const reply = (r: Omit<Extract<ToPc, { t: 'result' }>, 't' | 'id'>) => this.send(ws, { t: 'result', id: m.id, ...r });
        const fail = (err: unknown) => {
          const known = err instanceof HallError;
          if (!known) console.error('[agents]', err);
          reply({ ok: false, code: known ? err.code : 'INTERNAL', message: known ? err.message : 'Не получилось — подойдите к администратору' });
        };
        try {
          const guest = this.hall.guests.verify(m.login, m.pin);
          this.hall.assertTopupAmount(m.amount);
          if (!this.onTopup) throw new HallError('ONLINE_OFF', 'Онлайн-пополнение недоступно — пополните баланс у администратора');
          this.onTopup(guest.id, m.amount).then((t) => reply({ ok: true, payUrl: t.payUrl, amount: t.amount, expiresAt: t.expiresAt }), fail);
        } catch (err) {
          fail(err);
        }
      } else if (m.t === 'login' || m.t === 'logout') {
        // Гость входит или выходит сам. Ответ — result; новое состояние компьютер получит отдельным state
        const pcId = conn.pcId;
        const work = m.t === 'login' ? this.hall.guestLogin(pcId, m.login, m.pin, m.acceptRules) : this.hall.guestLogout(pcId);
        work.then(
          () => this.send(ws, { t: 'result', id: m.id, ok: true }),
          (err: unknown) => {
            const known = err instanceof HallError;
            if (!known) console.error('[agents]', err);
            this.send(ws, { t: 'result', id: m.id, ok: false, code: known ? err.code : 'INTERNAL', message: known ? err.message : 'Не получилось — подойдите к администратору' });
          },
        );
      }
    };
    // Сбой на одном сообщении — это сбой одного компьютера: он переподключится и начнёт с чистого состояния
    ws.on('message', (raw, isBinary) => {
      if (!guard('agents', () => onMessage(raw, isBinary))) ws.close(1011, 'internal');
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      // Соединение могли уже заменить новым от того же компьютера — его не трогаем
      if (conn && this.conns.get(conn.pcId)?.ws === ws) {
        this.conns.delete(conn.pcId);
        const gone = conn;
        guard('agents', () => this.markLost(gone));
      }
    });
    ws.on('error', () => ws.terminate());
  }

  private heartbeat(): void {
    for (const [pcId, c] of this.conns) {
      if (!c.alive) {
        this.conns.delete(pcId);
        guard('agents', () => this.markLost(c));
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
      // Отказал или не ответил вовремя — экран мог остаться открытым после конца сессии: повторяем, пока не подтвердит
      if (c.unconfirmed && Date.now() - c.unconfirmed.at > this.ackTimeoutMs) guard('agents', () => this.hall.resync(pcId));
    }
    guard('agents', () => this.sendSpent());
  }

  /** Гость без лимита видит, на сколько наиграл: сумма меняется раз в минуту — шлём, только когда изменилась */
  private sendSpent(): void {
    for (const s of this.hall.spentNow()) {
      const c = this.conns.get(s.pcId);
      const key = `${s.sessionId}:${s.minutes}:${s.sum}`;
      if (!c || c.spent === key) continue;
      c.spent = key;
      this.send(c.ws, { t: 'spent', sessionId: s.sessionId, minutes: s.minutes, sum: s.sum });
    }
  }
}
