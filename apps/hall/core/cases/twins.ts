import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentHub } from '../../src/agents.js';
import { createHallServer } from '../../src/api.js';
import { Backups } from '../../src/backup.js';
import { Cloud } from '../../src/cloud.js';
import { Db } from '../../src/db.js';
import { Hall } from '../../src/hall.js';
import { SimPc } from '../../src/sim.js';
import { Staff } from '../../src/staff.js';
import { Updates } from '../../src/updates.js';

/** Две кассы рядом — на Node.js и на Rust: одни и те же запросы обеим, ответы сравниваются целиком */

const exe = process.env.LINK_EXE ?? fileURLToPath(new URL(`../target/debug/examples/link${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
export const SEED = Number(process.env.SEED ?? 1);
export const MIN = 60_000;
export const root = mkdtempSync(join(tmpdir(), 'tillo-twins-'));
export const closers: Array<() => unknown> = [];
after(async () => {
  for (const c of closers.reverse()) await c();
  rmSync(root, { recursive: true, force: true });
});

export function random(seed: number) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  return { rnd, int, pick: <T>(a: readonly T[]): T => a[int(0, a.length - 1)], chance: (p: number) => rnd() < p };
}

export interface Kassa {
  port: number;
  tokens: Record<string, string>;
  sims: Map<number, SimPc>;
  forward: (ms: number) => Promise<unknown>;
}
const ui = join(root, 'ui');
mkdirSync(join(ui, 'assets'), { recursive: true });
writeFileSync(join(ui, 'index.html'), '<!doctype html><title>Касса</title>');
writeFileSync(join(ui, 'assets', 'app-1.js'), 'console.log(1);\n'.repeat(500));
writeFileSync(join(ui, 'assets', 'x.png'), Buffer.from([1, 2, 3]));

export const clock = { t: Date.UTC(2026, 11, 22, 9, 0) };

/** Подставной сайт и ключи проверки подписей */
export interface Site {
  url?: string;
  live?: boolean;
  everyMs?: number;
  heartbeatMs?: number;
  licenseKey?: string;
  releaseKey?: string;
  /** Только Rust: файл сертификатов, которым верит система */
  trust?: string;
}
function siteEnv(name: string, o: Site): Record<string, string> {
  const env: Record<string, string> = {};
  const file = (what: string, pem: string) => {
    const path = join(root, `${name}.${what}.pem`);
    writeFileSync(path, pem);
    return path;
  };
  if (o.url) env.LINK_SITE = o.url;
  if (o.live) env.LINK_SITE_LIVE = '1';
  if (o.everyMs) env.LINK_SITE_EVERY = String(o.everyMs);
  if (o.heartbeatMs) env.LINK_SITE_HEARTBEAT = String(o.heartbeatMs);
  if (o.licenseKey) env.LINK_LICENSE_KEY = file('license', o.licenseKey);
  if (o.releaseKey) env.LINK_RELEASE_KEY = file('release', o.releaseKey);
  if (o.trust) env.SSL_CERT_FILE = o.trust;
  return env;
}

export async function nodeKassa(name: string, o: Site = {}): Promise<Kassa> {
  const mine = { t: clock.t };
  const path = join(root, `${name}.db`);
  const db = new Db(path);
  const now = () => mine.t;
  const hall = new Hall(db, { now, tzOffsetMin: 300, licenseKey: o.licenseKey ?? '', wake: async () => 1, wakeWaitMs: 800 });
  const hub = new AgentHub(hall, { ackTimeoutMs: 400, pingMs: 60_000 });
  const staff = new Staff(db, now);
  if (o.releaseKey) hall.attachUpdates(new Updates(join(root, `${name}.updates`), o.releaseKey));
  const cloud = o.url ? new Cloud(db, hall, { url: o.url, version: '0.1.0', machine: 'KASSA', timeoutMs: 2000, heartbeatMs: o.heartbeatMs ?? 0, creditEveryMs: 0, licenseEveryMs: 0, live: !!o.live }) : undefined;
  if (cloud) {
    cloud.attachStaff(staff);
    hub.onTopup = (guestId, amount) => cloud.createOnlineTopup(guestId, amount, 'гость с компьютера');
    if (o.everyMs) cloud.start(o.everyMs);
  }
  const server = createHallServer({ hall, hub, staff, cloud, uiDir: ui, backups: new Backups(db, path, join(root, `${name}.copies`), now, 300) });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(async () => (await cloud?.stop(), await hub.close(), server.close(), db.close()));
  return { port: (server.address() as AddressInfo).port, tokens: {}, sims: new Map(), forward: async (ms) => ((mine.t += ms), hall.tick()) };
}

export async function rustKassa(name: string, o: Site = {}): Promise<Kassa> {
  const child = spawn(exe, [join(root, `${name}.db`), '400', '60000'], { stdio: ['pipe', 'pipe', process.env.LINK_LOG ? 'inherit' : 'ignore'], env: { ...process.env, LINK_NOW: String(clock.t), HALL_UI: ui, ...siteEnv(name, o) } });
  // Windows не отдаёт файл базы, пока программа не закрылась совсем
  closers.push(() => new Promise((r) => (child.exitCode === null ? (child.once('exit', r), child.kill()) : r(null))));
  const lines = createInterface({ input: child.stdout! });
  const { port } = await new Promise<{ port: number }>((r) => lines.once('line', (l) => r(JSON.parse(l))));
  const waiting = new Map<number, () => void>();
  lines.on('line', (l) => waiting.get(JSON.parse(l).n)?.());
  let n = 0;
  const act = (op: object) => new Promise<void>((r) => (waiting.set(++n, r), child.stdin!.write(`${JSON.stringify({ n, ...op })}\n`)));
  return { port, tokens: {}, sims: new Map(), forward: (ms) => act({ op: 'clock', shift: ms }).then(() => act({ op: 'tick' })) };
}

export type Ask = { method: string; path: string; body?: unknown; raw?: string; as?: string | null; headers?: Record<string, string> };
export type Told = { status: number; body: any; headers: Record<string, unknown> };

export function send(k: Kassa, a: Ask): Promise<Told> {
  const token = a.as ? k.tokens[a.as] : undefined;
  const text = a.raw ?? (a.body === undefined ? undefined : JSON.stringify(a.body));
  return new Promise((resolve, reject) => {
    const req = request(
      { port: k.port, host: '127.0.0.1', method: a.method, path: a.path, headers: { ...(text === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...a.headers } },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (c) => parts.push(c)).on('end', () => {
          const all = Buffer.concat(parts);
          let body: unknown = all.toString('base64');
          if (String(res.headers['content-type']).includes('json')) body = JSON.parse(all.toString());
          resolve({ status: res.statusCode!, body, headers: res.headers });
        });
      },
    );
    req.on('error', reject);
    req.end(text);
  });
}

/** Своё у каждого сервера: номера для сайта, ключи, коды, порт. Вид проверяем, значение — нет */
const OWN: Record<string, RegExp> = { extId: /^[0-9a-f-]{36}$/, token: /^[\w-]{43}$/, certFingerprint: /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, dir: /(copies|updates)$/, port: /^\d+$/ };
export const same = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v ?? null), (k, x: unknown) => {
    // Что компьютер сообщил о себе, приходит своим чередом — сверяется отдельно
    if (k === 'reported' && typeof x !== 'number') return undefined;
    if (k === 'addresses' && Array.isArray(x)) return x.map((a) => String(a).split(':')[0]);
    if (k === 'size') return typeof x;
    // Время файла копии — настоящее, а не с остановленных часов
    if (k === 'items' && Array.isArray(x)) return x.map((f) => ({ ...f, at: typeof f.at }));
    // Номер дал сайт — он у обеих один
    if (k === 'extId' && /^site-/.test(String(x))) return x;
    if (k in OWN && x !== null && x !== '*') {
      assert.match(String(x), OWN[k], k);
      return '*';
    }
    // Подставной сайт у каждой кассы свой
    if (typeof x === 'string' && /^https?:\/\/(127\.0\.0\.1|localhost):\d+/.test(x)) return x.replace(/:\d+/, ':*');
    // Код подключения — шесть цифр; код ошибки — слово
    return k === 'code' && /^\d{6}$/.test(String(x)) ? '*' : x;
  });

export const seen = new Map<string, number>();

export async function pairOf(name: string, sites: [Site, Site] = [{}, {}]) {
  const [node, rust] = [await nodeKassa(`${name}-node`, sites[0]), await rustKassa(`${name}-rust`, sites[1])];
  closers.push(() => [...node.sims.values(), ...rust.sims.values()].forEach((s) => s.close()));
  let step = 0;
  const both = async (a: Ask): Promise<[Told, Told]> => {
    const [want, got] = await Promise.all([send(node, a), send(rust, a)]);
    // Испорченный запрос не по праву: отказ в обоих случаях, но форму Rust проверяет раньше права
    if (want.status === 403 && got.body.code === 'VALIDATION') return [want, got];
    // Без входа Rust не говорит и того, есть ли такой адрес
    if (want.status === 404 && got.status === 401) return [want, got];
    const about = `SEED=${SEED}, запрос ${++step}: ${a.as ?? 'без входа'} ${a.method} ${a.path} ${a.raw ?? JSON.stringify(a.body) ?? ''}`.slice(0, 900);
    assert.deepEqual({ status: got.status, body: same(got.body) }, { status: want.status, body: same(want.body) }, about);
    const key = `${a.method} ${a.path.split('?')[0].replace(/\d+/g, ':id')}`;
    seen.set(`${key} ${want.status}`, (seen.get(`${key} ${want.status}`) ?? 0) + 1);
    return [want, got];
  };
  return { node, rust, both };
}

/** Касса с администратором, кассиром, ценами и компьютерами */
export async function ready(name: string, pcs: number, sites?: [Site, Site]) {
  const k = await pairOf(name, sites);
  const { node, rust, both } = k;
  const enter = async (who: string, a: Ask) => {
    const [n, r] = await both(a);
    [node.tokens[who], rust.tokens[who]] = [n.body.token, r.body.token];
  };
  await enter('admin', { method: 'POST', path: '/api/setup', body: { clubName: 'Arena', login: 'Boss', name: ' Шахзод ', password: 'boss-pass' } });
  await both({ method: 'POST', path: '/api/staff', as: 'admin', body: { login: 'kassir', name: 'Дильшод', password: 'kassir-1', role: 'operator' } });
  await enter('operator', { method: 'POST', path: '/api/login', body: { login: 'kassir', password: 'kassir-1' } });
  await both({ method: 'PUT', path: '/api/tariffs', as: 'admin', body: { hourlyRate: 12_000 } });
  const join = async (made: [Told, Told]) => {
    await Promise.all(
      [node, rust].map(async (s, i) => {
        const sim = new SimPc(`ws://127.0.0.1:${s.port}/agent`, { machine: `M-${made[i].body.id}`, statusMs: 1e9 });
        await sim.pair(made[i].body.code);
        s.sims.set(made[i].body.id, sim);
      }),
    );
  };
  for (let i = 1; i <= pcs; i++) await join(await both({ method: 'POST', path: '/api/pcs', as: 'admin', body: { name: `ПК ${i}`, zone: i % 3 ? '' : 'VIP' } }));
  return { ...k, join };
}
