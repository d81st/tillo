import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, describe, test } from 'node:test';
import { connect as tlsConnect } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { AgentHub } from '../../src/agents.js';
import { Db } from '../../src/db.js';
import { Hall, HallError } from '../../src/hall.js';
import { SimPc } from '../../src/sim.js';

/**
 * Связь с компьютерами на двух серверах (учебник, глава 50): одни и те же сценарии с имитаторами компьютеров идут против
 * кассы на Node.js и против кассы на Rust (core/examples/link.rs). Снаружи они должны быть неотличимы.
 */

const exe = process.env.LINK_EXE ?? fileURLToPath(new URL(`../target/debug/examples/link${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const MIN = 60_000;
const ACK = 250;
const PING = 150;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const root = mkdtempSync(join(tmpdir(), 'tillo-link-'));
const closers: Array<() => unknown> = [];
after(async () => {
  for (const c of closers.reverse()) await c();
  rmSync(root, { recursive: true, force: true });
});

const pcContract = JSON.parse(readFileSync(new URL('../../../../contracts/hall-pc.json', import.meta.url), 'utf8')) as { fromPc: Record<string, any> };
type Reply = { ok?: any; code?: string; message?: string; broken?: string };
interface Kassa {
  url: string;
  do: (op: string, args?: Record<string, unknown>) => Promise<Reply>;
}

async function nodeKassa(): Promise<Kassa> {
  let shift = 0;
  let wakeWorks = true;
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => Date.now() + shift, tzOffsetMin: 300, licenseKey: '', wake: async () => (wakeWorks ? 1 : 0), wakeWaitMs: 800 });
  const hub = new AgentHub(hall, { ackTimeoutMs: ACK, pingMs: PING, helloTimeoutMs: 500, shotTimeoutMs: 400 });
  hub.onTopup = async (guest, amount) => ({ payUrl: `https://pay.example/${guest}`, amount, expiresAt: null });
  const url = `ws://127.0.0.1:${await hub.listen(0, '127.0.0.1')}/agent`;
  closers.push(() => hub.close());
  const operator = 'Кассир';
  const ops: Record<string, (a: any) => unknown> = {
    clock: (a) => void (shift += a.shift),
    tick: () => void hall.tick(),
    addPc: (a) => hall.addPc(a, operator),
    newCode: (a) => hall.newPairCode(a.id),
    removePc: (a) => hall.removePc(a.id, operator),
    enroll: () => hall.startEnrollment('', operator),
    tariff: (a) => hall.setTariff(a, operator),
    openShift: () => hall.openShift({ cashStart: 0, operator }),
    currentShift: () => hall.currentShift(),
    closeShift: () => hall.closeShift({ cashCounted: 0, operator }),
    addGuest: (a) => hall.addGuest(a.guest, operator),
    editGuest: (a) => hall.editGuest(a.id, a.edit, operator),
    topUp: (a) => hall.topUpGuest(a.id, { payment: { cash: a.cash }, operator, confirmed: true }),
    guestBalance: (a) => (({ balance, debt }) => [balance, debt])(hall.guests.get(a.id)),
    switch: (a) => (a.what === 'wifi' ? hall.setWifiAllowed(a.on, operator) : hall.setScreenshotsAllowed(a.on, operator)),
    start: (a) => hall.startSession({ ...a, guestName: 'Гость', operator }),
    stop: (a) => hall.stopSession(a.id, { payment: a.payment, operator }),
    session: (a) => hall.session(a.id),
    move: (a) => hall.moveSession(a.id, a.to, operator),
    pauseOffline: async () => (await hall.pauseOffline({ operator })).paused,
    offline: () => hall.offlineSessions(),
    message: (a) => hub.sendMessage(a.id, a.text),
    volume: (a) => hub.volume(a.id, a.level),
    power: (a) => hub.power(a.id, a.action),
    screenshot: async (a) => (({ mime, data, width }) => ({ mime, size: data.length, width }))(await hub.screenshot(a.id)),
    wake: async (a) => void (await hall.wakePc(a.id, operator)),
    wakeWorks: (a) => void (wakeWorks = a.on),
    about: (a) => ({
      online: hub.isOnline(a.id), net: hub.netOf(a.id), lostAt: hub.lostAt(a.id) !== null, wifiRefused: hub.wifiRefused(a.id),
      locked: hub.reported(a.id)?.locked ?? null, sensors: hub.reported(a.id)?.sensors ?? null, games: hub.gamesOf(a.id)?.found.length ?? null, blocked: hub.blockedOn(a.id).map((b) => b.count),
    }),
    events: () => hall.events(200).map((e) => e.kind),
    linkHistory: () => hall.links.history(1).items,
    spent: () => {},
  };
  return {
    url,
    do: async (op, args = {}) => {
      try {
        return { ok: (await ops[op](args)) ?? null };
      } catch (e) {
        return e instanceof HallError ? { code: e.code, message: e.message } : { broken: (e as Error).message };
      }
    },
  };
}

interface RustKassa extends Kassa {
  port: number;
  /** Тот же вход, но всякий адрес на нём — чужой */
  strange: number;
  udp: number;
  fingerprint: string;
  db: string;
  pid: number;
}
let started = 0;
async function rustKassa(db = join(root, `${++started}.db`), ping = PING): Promise<RustKassa> {
  const child = spawn(exe, [db, String(ACK), String(ping)], { stdio: ['pipe', 'pipe', process.env.LINK_LOG ? 'inherit' : 'ignore'] });
  // Windows не отдаёт файл базы, пока программа не закрылась совсем
  closers.push(() => new Promise((r) => (child.exitCode === null ? (child.once('exit', r), child.kill()) : r(null))));
  const waiting = new Map<number, (r: Reply) => void>();
  const lines = createInterface({ input: child.stdout! });
  const hello = await new Promise<any>((resolve, reject) => {
    child.once('exit', (code) => reject(new Error(`касса на Rust закрылась: ${code}`)));
    lines.once('line', (l) => resolve(JSON.parse(l)));
  });
  lines.on('line', (l) => {
    const { n, ...reply } = JSON.parse(l);
    waiting.get(n)?.(reply);
    waiting.delete(n);
  });
  let n = 0;
  return {
    ...hello,
    db,
    pid: child.pid,
    url: `ws://127.0.0.1:${hello.port}/agent`,
    do: (op, args = {}) =>
      new Promise((resolve) => {
        waiting.set(++n, resolve);
        child.stdin!.write(`${JSON.stringify({ n, op, ...args })}\n`);
      }),
  };
}

/** Касса с открытой сменой, ценой часа 12 000 и компьютером на связи */
async function club(kassa: Kassa, opts: ConstructorParameters<typeof SimPc>[1] = {}, mac = '') {
  await kassa.do('tariff', { zone: '', hourlyRate: 12_000 });
  await kassa.do('openShift');
  const pc = (await kassa.do('addPc', { name: 'ПК 1', mac })).ok;
  const sim = new SimPc(kassa.url, { machine: 'PC-1', statusMs: 50, ...opts });
  closers.push(() => sim.close());
  await sim.pair(pc.code);
  return { id: pc.id as number, code: pc.code as string, sim };
}
const HOUR = { purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } };
const net = async (k: Kassa) => (await k.do('currentShift')).ok.cash.net;
const online = async (k: Kassa, id: number, want: boolean) => {
  for (let i = 0; i < 100; i++) {
    if ((await k.do('about', { id })).ok.online === want) return;
    await sleep(20);
  }
  assert.fail(`компьютер ${want ? 'не появился на связи' : 'остался на связи'}`);
};
/** Соединение без имитатора: говорит что угодно и запоминает ответы */
async function raw(url: string, opts: object = {}) {
  const ws = new WebSocket(url, opts);
  const got: any[] = [];
  let closed: number | null = null;
  ws.on('message', (m) => got.push(JSON.parse(String(m))));
  ws.on('close', (code) => (closed = code));
  ws.on('error', () => {});
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  closers.push(() => ws.terminate());
  const until = async (f: () => unknown) => {
    for (let i = 0; i < 150; i++) {
      if (f()) return;
      await sleep(20);
    }
    assert.fail(`не дождались; закрыто: ${closed}, пришло: ${JSON.stringify(got).slice(0, 300)}`);
  };
  return { ws, got, until, code: () => closed, say: (m: unknown) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)) };
}

for (const [server, open] of [['Node.js', nodeKassa], ['Rust', rustKassa]] as const) {
  describe(`связь с компьютерами: ${server}`, { concurrency: 4 }, () => {
    test('код один раз, дальше ключ; неверные коды закрывают соединение, потом приём кодов для всех', async () => {
      const k = await open();
      const { id, code, sim } = await club(k);
      assert.deepEqual([sim.name, sim.state?.club, sim.locked], ['ПК 1', 'Tillo', true]);
      const again = new SimPc(k.url);
      await assert.rejects(again.pair(code), /BAD_CODE/);
      again.close();
      sim.close();
      await online(k, id, false);
      await sim.connect();
      await online(k, id, true);
      const thief = await raw(k.url);
      for (let i = 0; i < 5; i++) thief.say({ t: 'pair', code: '000000' });
      await thief.until(() => thief.code() === 4004);
      assert.equal(thief.got.filter((m) => m.code === 'BAD_CODE').length, 5);
      for (let c = 0; c < 2; c++) {
        const t = await raw(k.url);
        for (let i = 0; i < 5; i++) t.say({ t: 'pair', code: '000000' });
        await t.until(() => t.code() === 4004);
      }
      // Теперь не принимается и верный код
      const fresh = (await k.do('newCode', { id })).ok.code;
      const late = new SimPc(k.url);
      await assert.rejects(late.pair(fresh), /BAD_CODE/);
      assert.match(late.lastError!.message, /закрыт на несколько минут/);
      await k.do('clock', { shift: 6 * MIN });
      await late.pair((await k.do('newCode', { id })).ok.code);
      late.close();
      assert.ok((await k.do('events')).ok.includes('pc.pair_flood'));
    });

    test('старт: деньги — только когда компьютер подтвердил; молчит, отказал, не на связи — ничего не было', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      for (const mode of ['silent', 'refuse'] as const) {
        sim.ackMode = mode;
        assert.equal((await k.do('start', { pcId: id, ...HOUR })).code, 'PC_NO_ANSWER');
      }
      assert.equal(await net(k), 0);
      sim.ackMode = 'ok';
      const s = (await k.do('start', { pcId: id, ...HOUR })).ok;
      assert.equal(s.status, 'active');
      assert.deepEqual([sim.locked, sim.state!.session!.id, await net(k)], [false, s.extId, 12_000]);
      assert.equal((await k.do('start', { pcId: id, ...HOUR })).code, 'PC_BUSY');
      await k.do('stop', { id: s.id, payment: {} });
      await sim.until(() => sim.locked);
      sim.close();
      await online(k, id, false);
      assert.equal((await k.do('start', { pcId: id, ...HOUR })).code, 'PC_OFFLINE');
    });

    test('пока компьютер отвечает: цены поменяли — экран открыт; смену сдали — старт отменён, экран закрыт', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      const [s] = await Promise.all([k.do('start', { pcId: id, ...HOUR }), k.do('tariff', { zone: 'VIP', hourlyRate: 1 })]);
      assert.equal(s.ok.status, 'active');
      await sleep(PING);
      assert.equal(sim.locked, false);
      await k.do('stop', { id: s.ok.id, payment: {} });
      const back = await net(k);
      sim.ackMode = 'silent';
      const starting = k.do('start', { pcId: id, ...HOUR });
      await sleep(ACK / 3);
      await k.do('closeShift');
      sim.ackMode = 'ok';
      const r = await starting;
      assert.ok(['NO_SHIFT', 'PC_NO_ANSWER'].includes(r.code!), JSON.stringify(r));
      await sim.until(() => sim.locked);
      assert.equal(back, 200, 'за начатую минуту');
    });

    test('компьютер отказал или промолчал при завершении — касса повторяет, пока экран не закроется, и не дольше', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      for (const mode of ['refuse', 'silent'] as const) {
        const s = (await k.do('start', { pcId: id, ...HOUR })).ok;
        sim.ackMode = mode;
        await k.do('stop', { id: s.id, payment: {} });
        await sleep(50);
        assert.equal(sim.locked, false);
        sim.ackMode = 'ok';
        await sim.until(() => sim.locked, 3000);
      }
      await sleep(2 * PING);
      const seen = sim.history.length;
      await sleep(4 * PING);
      assert.equal(sim.history.length, seen);
    });

    test('диск склонировали вместе с ключом: второй просят о своём коде, первый играет дальше', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      await k.do('start', { pcId: id, ...HOUR });
      const clone = new SimPc(k.url, { machine: 'PC-2' });
      await assert.rejects(clone.connect(sim.key), /BAD_KEY/);
      await clone.until(() => clone.closeCode !== null);
      assert.deepEqual([clone.closeCode, sim.connected, sim.locked], [4003, true, false]);
      assert.ok((await k.do('events')).ok.includes('pc.clone'));
      // Та же машина ещё раз — старое соединение уступает место
      const same = new SimPc(k.url, { machine: 'PC-1' });
      await same.connect(sim.key);
      await sim.until(() => sim.closeCode === 4001);
      assert.deepEqual([same.locked, (await k.do('about', { id })).ok.online], [false, true]);
      same.close();
    });

    test('Wi-Fi: не принимается, пока не разрешат; код при этом не тратится', async () => {
      const k = await open();
      const { code, id } = (await k.do('addPc', { name: 'Ноутбук', mac: '' })).ok;
      const sim = new SimPc(k.url, { net: 'wifi' });
      await assert.rejects(sim.pair(code), /WIFI_OFF/);
      await k.do('switch', { what: 'wifi', on: true });
      await sim.pair(code);
      assert.equal((await k.do('about', { id })).ok.net, 'wifi');
      await k.do('switch', { what: 'wifi', on: false });
      assert.equal(sim.connected, true, 'идущую связь запрет не рвёт');
      sim.close();
      await online(k, id, false);
      await assert.rejects(sim.connect(), /WIFI_OFF/);
      assert.equal((await k.do('about', { id })).ok.wifiRefused, true);
    });

    test('гость: вход по ПИН на свой баланс и в долг, выход, пополнение; отказы — словами', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      const g = (await k.do('addGuest', { guest: { name: 'Азиз', login: 'aziz', pin: '1234' } })).ok;
      const login = async (l: string, p: string) => (await sim.login(l, p)).code ?? 'ок';
      assert.deepEqual([await login('aziz', '0000'), await login('кто', '1'), await login('aziz', '1234')], ['BAD_LOGIN', 'BAD_LOGIN', 'NO_BALANCE']);
      await k.do('topUp', { id: g.id, cash: 6000 });
      assert.equal(await login('aziz', '1234'), 'ок');
      await sim.until(() => !sim.locked);
      assert.deepEqual([sim.state!.session!.guest, sim.state!.session!.account], ['Азиз', true]);
      assert.equal(await login('aziz', '1234'), 'ок', 'вернулся в свою же сессию');
      assert.equal((await sim.logout()).ok, true);
      await sim.until(() => sim.locked);
      assert.equal((await sim.logout()).code, 'NOT_ACTIVE');
      assert.deepEqual((await k.do('guestBalance', { id: g.id })).ok, [5800, 0]);
      await k.do('editGuest', { id: g.id, edit: { creditLimit: 100_000 } });
      sim.ackMode = 'silent';
      assert.equal(await login('aziz', '1234'), 'PC_NO_ANSWER');
      assert.deepEqual((await k.do('guestBalance', { id: g.id })).ok, [5800, 0], 'сессии нет — нет и долга');
      sim.ackMode = 'ok';
      assert.equal(await login('aziz', '1234'), 'ок');
      assert.deepEqual((await k.do('guestBalance', { id: g.id })).ok, [0, 42_200]);
      const pay = await sim.topup('aziz', '1234', 20_000);
      assert.deepEqual([pay.ok, pay.payUrl, pay.amount, pay.expiresAt], [true, `https://pay.example/${g.id}`, 20_000, null]);
      assert.equal((await sim.topup('aziz', '9', 20_000)).code, 'BAD_LOGIN');
      assert.equal((await k.do('about', { id })).ok.online, true);
    });

    test('поручения: сообщение, громкость, перезагрузка, снимок экрана', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      assert.deepEqual([(await k.do('message', { id, text: 'Привет' })).ok, (await k.do('volume', { id, level: 35 })).ok, (await k.do('power', { id, action: 'reboot' })).ok], [true, true, true]);
      assert.deepEqual([sim.messages, sim.volume, sim.power], [['Привет'], 35, ['reboot']]);
      assert.equal((await k.do('screenshot', { id })).code, 'SHOTS_OFF');
      await k.do('switch', { what: 'screenshots', on: true });
      await sim.until(() => !!sim.state?.screenshots);
      const shot = (await k.do('screenshot', { id })).ok;
      assert.deepEqual([shot.mime, shot.width, shot.size > 100], ['image/svg+xml', 1280, true]);
      // Перезагрузка из кассы — не обрыв
      sim.close();
      await online(k, id, false);
      assert.deepEqual((await k.do('linkHistory')).ok.map((h: any) => h.kind), ['power']);
      assert.deepEqual([(await k.do('message', { id, text: '?' })).ok, (await k.do('screenshot', { id })).code], [false, 'OFFLINE']);
      const old = await club(await open(), { silentShots: true });
      assert.ok(old.id);
    });

    test('железо и показания: доходят, показания держатся до следующих, замена памяти — в журнале', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      const [hardware, sensors] = ['status с железом', 'status с показаниями'].map((n) => pcContract.fromPc[n]);
      const sent = async (m: object) => (sim.sendRaw(JSON.stringify(m)), await sleep(60));
      await sent(hardware);
      assert.equal((await k.do('about', { id })).ok.sensors, null);
      await sent(sensors);
      // Обычные статусы идут каждые 50 мс и показаний не несут
      await sleep(150);
      assert.deepEqual((await k.do('about', { id })).ok.sensors, sensors.sensors);
      await sent(hardware);
      await sent({ ...hardware, hardware: { ...hardware.hardware, ramMb: 8192 } });
      assert.deepEqual((await k.do('events')).ok.filter((e: string) => e.startsWith('pc.hardware')), ['pc.hardware']);
      assert.equal(sim.connected, true);
    });

    test('включение по сети: дождались — гость сел; не ушло или не включился — отказ', async () => {
      const k = await open();
      const { id, sim } = await club(k, {}, 'AA:BB:CC:DD:EE:01');
      sim.close();
      await online(k, id, false);
      const starting = k.do('start', { pcId: id, ...HOUR });
      await sleep(100);
      await sim.connect();
      const s = (await starting).ok;
      assert.deepEqual([s?.status, sim.locked], ['active', false]);
      await k.do('stop', { id: s.id, payment: {} });
      sim.close();
      await online(k, id, false);
      const r = await k.do('start', { pcId: id, ...HOUR });
      assert.deepEqual([r.code, /включить по сети не получилось/.test(r.message!)], ['PC_OFFLINE', true]);
      await k.do('wakeWorks', { on: false });
      assert.equal((await k.do('wake', { id })).code, 'WAKE_FAILED');
      const kinds = (await k.do('events')).ok.filter((e: string) => e === 'pc.wake').length;
      assert.equal(kinds, 2);
    });

    test('мусор, чужие ответы и молчуны никому не мешают', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      const junk = await raw(k.url);
      junk.say({ t: 'status', locked: true, sessionId: null });
      for (let i = 0; i < 3; i++) junk.say('{');
      await junk.until(() => junk.code() === 4004);
      assert.deepEqual(junk.got.map((m) => m.code), ['NO_HELLO', 'BAD_MESSAGE', 'BAD_MESSAGE', 'BAD_MESSAGE']);
      const [binary, big, quiet] = [await raw(k.url), await raw(k.url), await raw(k.url)];
      binary.ws.send(Buffer.from([1, 2, 3]));
      big.say('x'.repeat(17 * 1024));
      await binary.until(() => binary.code() === 4004);
      await big.until(() => big.code() === 4004);
      await quiet.until(() => quiet.code() === 4004);
      const wrong = await raw(k.url);
      wrong.say({ t: 'hello', key: 'x'.repeat(43) });
      await wrong.until(() => wrong.code() === 4003);
      // Второй компьютер подтверждает всё подряд за первый
      const other = (await k.do('addPc', { name: 'ПК 2', mac: '' })).ok;
      const liar = await raw(k.url);
      liar.say({ t: 'pair', code: other.code });
      await liar.until(() => liar.got.some((m) => m.t === 'welcome'));
      sim.ackMode = 'silent';
      const starting = k.do('start', { pcId: id, ...HOUR });
      for (let i = 0; i < 40; i++) liar.say({ t: 'ack', id: i, ok: true });
      assert.equal((await starting).code, 'PC_NO_ANSWER');
      // Представился второй раз — ничего не меняется
      liar.say({ t: 'hello', key: 'x'.repeat(43) });
      liar.say({ t: 'call' });
      await sleep(100);
      assert.equal(liar.code(), null);
      assert.ok((await k.do('events')).ok.includes('pc.call'));
    });

    test('компьютер завис: на пинг не отвечает — не на связи; пауза всем — с момента пропажи', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      const s = (await k.do('start', { pcId: id, ...HOUR })).ok;
      sim.close();
      // Настоящая программа отвечает на пинг сама; эта — нет
      const stuck = await raw(k.url, { autoPong: false });
      stuck.say({ t: 'hello', key: sim.key, machine: 'PC-1' });
      await stuck.until(() => stuck.got.some((m) => m.t === 'welcome'));
      await online(k, id, false);
      await k.do('clock', { shift: 10 * MIN });
      assert.equal((await k.do('offline')).ok.length, 1);
      assert.equal((await k.do('pauseOffline')).ok, 1);
      const paused = (await k.do('session', { id: s.id })).ok;
      assert.deepEqual([paused.status, paused.playedMinutes], ['paused', 1], 'десять минут, пока кассир не заметил, гость не потерял');
      await sim.connect();
      assert.deepEqual([sim.locked, sim.state!.session!.paused], [true, true]);
      const { kind, guests, fault } = (await k.do('linkHistory')).ok.at(-1);
      assert.deepEqual([kind, guests, fault], ['lost', ['Гость'], true]);
    });

    test('без лимита: гость видит, на сколько наиграл; убранный из зала компьютер отключается', async () => {
      const k = await open();
      const { id, sim } = await club(k);
      const s = (await k.do('start', { pcId: id, purchase: null, payment: {} })).ok;
      await k.do('clock', { shift: 30 * MIN });
      await sim.until(() => sim.state?.session?.spent?.sum === 6200, 3000);
      assert.deepEqual(sim.state!.session!.spent, { minutes: 31, sum: 6200 });
      await k.do('stop', { id: s.id, payment: { cash: 6200 } });
      await k.do('removePc', { id });
      await sim.until(() => sim.closeCode === 4003);
      await assert.rejects(sim.connect(), /BAD_KEY/);
    });
  });
}

describe('связь с компьютерами: только Rust', { concurrency: 4 }, () => {
  test('сломалось одно действие — касса работает дальше', async () => {
    const k = await rustKassa();
    const { id, sim } = await club(k);
    assert.equal((await k.do('panic')).code, 'INTERNAL');
    assert.equal((await k.do('start', { pcId: id, ...HOUR })).ok.status, 'active');
    assert.equal(sim.locked, false);
  });

  test('подбор ПИН не замораживает кассу: пока ядра считают, остальные получают ответ сразу', async () => {
    // Процессор занят нарочно: связь проверяем так же редко, как в настоящей кассе, иначе она оборвётся от нагрузки
    const k = await rustKassa(undefined, 5000);
    const { sim } = await club(k);
    for (let i = 0; i < 8; i++) await k.do('addGuest', { guest: { name: `Г${i}`, login: `guest${i}`, pin: '1234' } });
    let busy = true;
    const guess = (async () => {
      for (let i = 0; i < 24; i++) await sim.login(`guest${i % 8}`, '0000');
      busy = false;
    })();
    let worst = 0;
    while (busy) {
      const t = performance.now();
      await k.do('currentShift');
      worst = Math.max(worst, performance.now() - t);
      await sleep(5);
    }
    await guess;
    assert.ok(worst < 60, `самый долгий ответ — ${worst.toFixed(0)} мс`);
  });

  test('шифрование: сертификат свой и постоянный, чужим открыто не отвечаем', async () => {
    const k = await rustKassa();
    const seen = (port: number) =>
      new Promise<X509Certificate>((resolve, reject) => {
        const s = tlsConnect({ port, host: '127.0.0.1', rejectUnauthorized: false }, () => {
          resolve(new X509Certificate(s.getPeerCertificate(true).raw));
          s.destroy();
        });
        s.on('error', reject);
      });
    const cert = await seen(k.strange);
    const print = createHash('sha256').update(cert.raw).digest('hex').toUpperCase().match(/../g)!.join(':');
    assert.equal(print, k.fingerprint);
    assert.match(cert.subject, /Tillo Hall Tillo/);
    assert.match(cert.subjectAltName!, /localhost.*127\.0\.0\.1/);
    // Программа ПК по сети — через шифрование
    const secure = await raw(`wss://127.0.0.1:${k.strange}/agent`, { rejectUnauthorized: false });
    secure.say({ t: 'hello', key: 'x'.repeat(43) });
    await secure.until(() => secure.code() === 4003);
    const status = (host: string) =>
      new Promise<[number, string | undefined]>((resolve) =>
        request({ port: k.strange, host: '127.0.0.1', path: '/x?y=1', headers: { host } }, (r) => resolve([r.statusCode!, r.headers.location])).end(),
      );
    assert.deepEqual(await status('kassa.local:4780'), [308, 'https://kassa.local:4780/x?y=1']);
    assert.deepEqual(await status('bad"host'), [400, undefined]);
    await assert.rejects(raw(`ws://127.0.0.1:${k.strange}/agent`), /308/);
    // Мусор вместо запроса и молчание порт не занимают
    const junk = netConnect(k.port, '127.0.0.1', () => junk.end('\x00\x01'));
    // Node.js открывает ту же базу и берёт тот же сертификат — программам на ПК ничего не менять
    const db = new Db(k.db);
    const node = new Hall(db, { licenseKey: '' });
    closers.push(() => db.close());
    assert.equal(node.tlsFingerprint, k.fingerprint);
    // И наоборот
    const path = join(root, 'from-node.db');
    const own = new Db(path);
    const mine = new Hall(own, { licenseKey: '' }).tlsFingerprint;
    own.close();
    assert.equal((await rustKassa(path)).fingerprint, mine);
  });

  test('поиск кассы в сети: свой вопрос — ответ, чужое — тишина, не больше двадцати в секунду', async () => {
    const k = await rustKassa();
    const s = createSocket('udp4');
    closers.push(() => s.close());
    const got: any[] = [];
    s.on('message', (m) => got.push(JSON.parse(String(m))));
    const ask = (t: string) => new Promise((r) => s.send(t, k.udp, '127.0.0.1', r));
    await ask('кто тут');
    await ask(`TILLO-HALL?${' '.repeat(60)}`);
    await sleep(100);
    assert.equal(got.length, 0);
    await ask('TILLO-HALL?\n');
    for (let i = 0; i < 100 && !got.length; i++) await sleep(10);
    const { id, hall, ...rest } = got[0];
    assert.deepEqual(rest, { t: 'tillo-hall', v: 1, port: k.port, club: 'Tillo' });
    assert.match(id + hall, /^[0-9a-f-]{72}$/);
    for (let i = 0; i < 60; i++) await ask('TILLO-HALL?');
    await sleep(200);
    assert.ok(got.length <= 20, `ответов ${got.length}`);
  });
});
