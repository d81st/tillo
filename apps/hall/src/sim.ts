import { WebSocket } from 'ws';
import type { PcState, Sensors, ToPc } from './protocol.js';

/**
 * Имитатор программы игрового компьютера: подключается к серверу зала так же, как настоящая программа,
 * применяет присланное состояние и подтверждает его. Экрана и блокировки у него нет — только то, что видит касса.
 * Нужен, чтобы проверять зал без единого настоящего компьютера: в проверках и в демонстрации на 40 «ПК».
 */
/** Ответ кассы на login, logout и topup */
export type SimResult = { ok: boolean; code?: string; message?: string; payUrl?: string; amount?: number; expiresAt?: number | null };

export class SimPc {
  key: string | null = null;
  name = '';
  /** Последнее состояние от кассы */
  state: PcState | null = null;
  /** Громкость «компьютера» — меняет касса командой volume */
  volume = 60;
  /** Все состояния по порядку — проверки смотрят, что именно приходило */
  readonly history: PcState[] = [];
  readonly messages: string[] = [];
  readonly power: string[] = [];
  /** Как себя ведёт «компьютер»: ok — подтверждает, silent — молчит (завис), refuse — отвечает отказом */
  ackMode: 'ok' | 'silent' | 'refuse' = 'ok';
  /** Разница между часами зала и своими: по ней компьютер считает остаток времени */
  serverOffset = 0;
  lastError: { code: string; message: string } | null = null;
  closeCode: number | null = null;
  private ws: WebSocket | null = null;
  private statusTimer: NodeJS.Timeout | null = null;
  private waiters: Array<() => void> = [];
  private seq = 0;
  /** Сколько ошибок прислала касса — непонятое сообщение она отвергает ошибкой, а не ответом result */
  private errors = 0;
  private readonly results = new Map<number, SimResult>();

  constructor(
    private readonly url: string,
    private readonly opts: { machine?: string; version?: string; now?: () => number; statusMs?: number; net?: 'cable' | 'wifi' | 'other'; silentShots?: boolean; sensors?: Sensors } = {},
  ) {}

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** Экран закрыт: нет сессии, пауза или купленное время вышло (компьютер блокируется сам, не дожидаясь кассы) */
  get locked(): boolean {
    const s = this.state;
    if (!s || s.locked || !s.session) return true;
    return s.session.endsAt !== null && this.now() + this.serverOffset >= s.session.endsAt;
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Первое подключение: код из кассы → постоянный ключ */
  pair(code: string): Promise<void> {
    return this.open({ t: 'pair', code, machine: this.opts.machine ?? 'sim', version: this.opts.version ?? 'sim-1', net: this.opts.net });
  }

  /** Обычное подключение по ключу (после перезапуска программы или обрыва связи) */
  connect(key = this.key): Promise<void> {
    if (!key) return Promise.reject(new Error('Ключа нет — сначала pair(code)'));
    return this.open({ t: 'hello', key, machine: this.opts.machine ?? 'sim', version: this.opts.version ?? 'sim-1', net: this.opts.net });
  }

  private open(first: object): Promise<void> {
    this.close();
    this.lastError = null;
    this.closeCode = null;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    this.lastGames = '';
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };
      ws.on('open', () => ws.send(JSON.stringify(first)));
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as ToPc;
        if (m.t === 'paired') {
          this.key = m.key;
          this.name = m.pcName;
        } else if (m.t === 'welcome') {
          this.serverOffset = m.serverTime - this.now();
          this.apply(m.state);
          this.statusTimer = setInterval(() => this.sendStatus(), this.opts.statusMs ?? 2000);
          this.statusTimer.unref();
          done();
        } else if (m.t === 'state') {
          this.serverOffset = m.serverTime - this.now();
          if (this.ackMode === 'silent') return;
          if (this.ackMode === 'refuse') {
            ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: false, error: 'не могу' }));
            return;
          }
          this.apply(m.state);
          ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
          this.sendStatus();
        } else if (m.t === 'spent') {
          // Как настоящая программа: сумма прошлой сессии к новому гостю не попадает
          if (this.state?.session?.id === m.sessionId) this.state.session.spent = { minutes: m.minutes, sum: m.sum };
        } else if (m.t === 'message') {
          this.messages.push(m.text);
          ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
        } else if (m.t === 'power') {
          this.power.push(m.action);
          ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
        } else if (m.t === 'volume') {
          this.volume = m.level;
          ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
          this.sendStatus();
        } else if (m.t === 'shot') {
          // Старая версия программы снимков не знает — молчит
          if (this.opts.silentShots) return;
          // Снимок — нарисованный «рабочий стол»; выключено в кассе — отказ, как у настоящей программы
          if (!this.state?.screenshots) ws.send(JSON.stringify({ t: 'shot', id: m.id, ok: false, error: 'Снимки экрана выключены в кассе' }));
          else ws.send(JSON.stringify({ t: 'shot', id: m.id, ok: true, mime: 'image/svg+xml', data: Buffer.from(this.fakeScreen()).toString('base64'), width: 1280, height: 720 }));
        } else if (m.t === 'result') {
          const { t: _t, id: _id, ...rest } = m;
          this.results.set(m.id, rest);
        } else if (m.t === 'error') {
          this.lastError = { code: m.code, message: m.message };
          this.errors++;
          done(new Error(m.code));
        }
        this.wake();
      });
      ws.on('close', (code) => {
        this.closeCode = code;
        if (this.statusTimer) clearInterval(this.statusTimer);
        done(new Error(`closed ${code}`));
        this.wake();
      });
      ws.on('error', (err) => done(err));
    });
  }

  /** Картинка «экрана» имитатора: что сейчас на компьютере */
  private fakeScreen(): string {
    const s = this.state;
    const busy = !!s?.session && !s.locked;
    const title = busy ? `${s!.session!.guest || 'Гость'} — играет` : s?.service ? 'На обслуживании' : 'Экран блокировки';
    const esc = (t: string) => t.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
<rect width="1280" height="720" fill="${busy ? '#1d3b5c' : '#0b0f19'}"/>
${busy ? '<rect x="120" y="90" width="1040" height="520" rx="8" fill="#0f1726" stroke="#3b82f6" stroke-width="2"/><text x="640" y="380" font-family="sans-serif" font-size="56" fill="#93c5fd" text-anchor="middle">CS2</text>' : ''}
<text x="640" y="${busy ? 670 : 340}" font-family="sans-serif" font-size="36" fill="#f1f5f9" text-anchor="middle">${esc(s?.pcName ?? '')} · ${esc(title)}</text>
</svg>`;
  }

  /**
   * Что «установлено» на имитаторе: игры списка с этими номерами Steam / путями. И что он «нашёл» сам —
   * касса предложит добавить найденное в список
   */
  installedGames: string[] = ['steam:730', 'steam:570', 'exe:C:\\Games\\Minecraft\\Minecraft.exe'];
  foundGames: Array<{ kind: 'steam' | 'epic' | 'exe'; launch: string; name: string; args: string }> = [
    { kind: 'steam', launch: '730', name: 'Counter-Strike 2', args: '' },
    { kind: 'steam', launch: '570', name: 'Dota 2', args: '' },
    { kind: 'epic', launch: 'Fortnite', name: 'Fortnite', args: '' },
  ];
  private lastGames = '';

  private reportGames(state: PcState): void {
    const installed = state.games.filter((g) => this.installedGames.includes(`${g.kind}:${g.launch}`)).map((g) => g.id);
    const msg = JSON.stringify({ t: 'games', installed, found: this.foundGames });
    if (msg === this.lastGames) return;
    this.lastGames = msg;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(msg);
  }

  private apply(state: PcState): void {
    this.state = state;
    this.reportGames(state);
    this.name = state.pcName;
    this.history.push(state);
  }

  private sendStatus(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: 'status', locked: this.locked, sessionId: this.state?.session?.id ?? null, sound: { muted: !!this.state?.muted, volume: this.volume }, sensors: this.opts.sensors }));
  }

  /** Гость пополняет баланс с экрана: ответ — ссылка на оплату для QR */
  topup(login: string, pin: string, amount: number): Promise<SimResult> {
    return this.ask({ t: 'topup', login, pin, amount });
  }

  /** Гость садится сам: логин и ПИН. Ответ кассы — принято или нет и что показать гостю */
  login(login: string, pin: string, acceptRules = false): Promise<SimResult> {
    return this.ask({ t: 'login', login, pin, ...(acceptRules ? { acceptRules: true } : {}) });
  }

  /** Гость нажал «Позвать администратора» */
  callAdmin(): void {
    this.sendRaw(JSON.stringify({ t: 'call' }));
  }

  /** Гость с аккаунтом закончил сам */
  logout(): Promise<SimResult> {
    return this.ask({ t: 'logout' });
  }

  private async ask(msg: Record<string, unknown>): Promise<SimResult> {
    const id = ++this.seq;
    const errors = this.errors;
    this.ws?.send(JSON.stringify({ ...msg, id }));
    await this.until(() => this.results.has(id) || this.errors > errors);
    if (!this.results.has(id)) return { ok: false, code: this.lastError?.code, message: this.lastError?.message };
    const out = this.results.get(id)!;
    this.results.delete(id);
    return out;
  }

  /** Отправить произвольное сообщение — проверки шлют так мусор и чужие команды */
  sendRaw(data: string): void {
    this.ws?.send(data);
  }

  /** Дождаться, пока условие станет верным (после очередного сообщения от кассы) */
  async until(cond: () => boolean, timeoutMs = 2000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!cond()) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('Не дождались условия');
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.min(left, 50));
        this.waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  /** Оборвать связь: «выдернули кабель» или закрыли программу */
  close(): void {
    if (this.statusTimer) clearInterval(this.statusTimer);
    this.ws?.terminate();
    this.ws = null;
  }
}
