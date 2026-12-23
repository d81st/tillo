/**
 * Случаи для сверки сервера зала на Rust с нынешним (учебник, глава 43): одни и те же данные прогоняются через
 * TypeScript, ответы пишутся в cases/*.json (в git не входят), а проверки core/tests сравнивают с ними ответы Rust.
 *   cd apps/hall && npm run core:cases && (cd core && cargo test)
 * CASES=200000 — больше случайных случаев; SEED — другой набор (номер набора печатается).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import * as B from '../../src/billing.js';
import { AgentHub } from '../../src/agents.js';
import { STEPS } from '../../src/db.js';
import { SHOT_MAX, fromPcSchema, type PcState } from '../../src/protocol.js';
import { startShow } from '../../src/show.js';

const COUNT = Number(process.env.CASES ?? 20_000);
const SEED = Number(process.env.SEED ?? 1);
const out = (name: string, data: unknown[]) => writeFileSync(new URL(`${name}.json`, import.meta.url), data.map((x) => JSON.stringify(x)).join('\n'));

/** Случайные числа, одинаковые при одном SEED (mulberry32) */
let state = SEED;
const rnd = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const int = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1));
const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/* ---------- Схема базы: один источник — src/db.ts ---------- */

// Этот файл в git входит: сервер на Rust собирается с ним. Новый шаг в db.ts — запустить core:cases и отправить вместе
writeFileSync(new URL('../src/schema.sql', import.meta.url), `-- Пишет npm run core:cases из apps/hall/src/db.ts — руками не править\n${STEPS.map((s, i) => `-- >>> шаг ${i + 1}\n${s.trim()}\n`).join('')}`);

/* ---------- Деньги и время ---------- */

const MIN = 60_000;
const DAY = 1440 * MIN;
const rate = () => pick([0, 1, 7, 8_000, 10_000, 12_000, 19_500, 15_001, int(0, 200_000)]);
const minute = () => pick([0, 480, 1080, 1320, 1439, 1440, int(0, 1440)]);
const days = () => Array.from({ length: int(0, 8) }, () => int(0, 6));
const tariff = (): B.Tariff => ({
  zone: 'VIP',
  hourlyRate: rate(),
  bands: Array.from({ length: int(0, 4) }, () => ({ from: minute(), to: minute(), hourlyRate: rate(), ...(rnd() < 0.5 ? { days: days() } : {}) })),
  ...(rnd() < 0.4 ? { discountPct: pick([-5, 0, 3, 10, 33, 50, 100, 120]) } : {}),
});
/** Моменты: обычные, ровно на границе минуты и суток, до 1970 года (часы компьютера сбились) */
const moment = () => {
  const day = pick([int(20_000, 21_500), int(-400, 400)]) * DAY;
  return day + pick([0, int(0, 1440) * MIN, int(0, DAY), int(0, 1440) * MIN + pick([-1, 1])]);
};
const tz = () => pick([300, 300, 0, -720, 840, 330]);
const segments = (from: number): B.Segment[] => {
  const list: B.Segment[] = [];
  let t = from;
  for (let i = int(0, 5); i >= 0; i--) {
    const len = pick([0, 1, 30_000, MIN, int(0, 5 * 60) * MIN, int(0, 5 * 60 * MIN), -int(0, MIN)]);
    list.push({ from: t, to: i === 0 && rnd() < 0.5 ? null : t + len });
    t += len + int(0, 60 * MIN);
  }
  return list;
};

const billing: unknown[] = [];
const add = (fn: string, args: Record<string, unknown>, result: unknown) => billing.push({ fn, ...args, result });
for (let i = 0; i < COUNT; i++) {
  const t = tariff();
  const from = moment();
  const z = tz();
  const minutes = pick([0, 1, 25, 60, 180, int(0, 3000)]);
  const amount = pick([0, 99, 100, 12_000, int(0, 300_000)]);
  const max = pick([0, 60, 4320]);
  const segs = segments(from);
  const now = segs.at(-1)!.from + pick([0, 1, -5, int(0, 6 * 60 * MIN)]);
  const bought = rnd() < 0.6 ? { paid: int(0, 100_000), minutes } : null;
  const pack: B.Package = { id: 1, name: '', zone: '', price: 0, minutes, untilMinute: rnd() < 0.5 ? int(0, 1439) : null, saleFrom: rnd() < 0.7 ? minute() : null, saleTo: minute() };
  const ds = days();
  add('rate', { tariff: t, from, tz: z }, B.rateAtMs(t, from, z));
  add('price', { tariff: t, from, minutes, tz: z }, B.priceForMinutes(t, from, minutes, z));
  add('minutes', { tariff: t, from, amount, max, tz: z }, B.minutesForAmount(t, from, amount, z, max));
  add('played', { segments: segs, now }, [B.playedMs(segs, now), B.playedMinutes(segs, now)]);
  add('charge', { tariff: t, segments: segs, now, bought, tz: z }, B.chargeFor({ tariff: t, segments: segs, now, tzOffsetMin: z, paid: bought?.paid ?? null, plannedMinutes: bought?.minutes ?? null }));
  add('package', { minutes, until: pack.untilMinute, sale: pack.saleFrom === null ? null : [pack.saleFrom, pack.saleTo], now, tz: z }, [B.packageMinutes(pack, now, z), B.packageOnSale(pack, now, z)]);
  add('round', { amount: amount - 50 }, B.roundUp(amount - 50));
  add('days', { days: ds }, [B.daysLabel(ds), B.normalizeDays(ds) ?? []]);
}
out('billing', billing);

/* ---------- Сообщения с игрового ПК: договор и его порча ---------- */

const contract = JSON.parse(readFileSync(new URL('../../../../contracts/hall-pc.json', import.meta.url), 'utf8')) as { fromPc: Record<string, Record<string, unknown>> };
const texts = ['', ' ', 'x', ' aziz ', '\ufeffаз\u00a0', '\u0085x', '123456', '12345', '1234567', '１２３４５６', '123456\n', '😀'.repeat(10), '😀'.repeat(11), 'image/png', 'image/gif', 'staged', 'wifi', 'steam', 'pair', 'status', 'toString'];
const values: unknown[] = [null, true, false, 0, -0, 1, 5.0, 1.5, -1, 100, 101, 999, 1000, 10_000_000, 10_000_001, 2 ** 53 - 1, 2 ** 53, 1e300, [], [1], [1, 'x'], [1.5], [null], {}, { muted: true, volume: 50 }, { muted: true, volume: 101 }, { state: 'failed', version: '1' }, { state: 'failed', version: '1', error: null }, ...texts];
for (const n of [19, 20, 21, 30, 31, 40, 41, 100, 101, 120, 121, 200, 201, 260, 261]) values.push('я'.repeat(n));
values.push(Array.from({ length: 1000 }, (_, i) => i), Array.from({ length: 1001 }, (_, i) => i));
const game = { kind: 'epic', launch: 'a', name: 'b' };
values.push([game], [{ ...game, args: null }], [{ ...game, kind: 'gog' }], [{ ...game, extra: 1 }], Array.from({ length: 500 }, () => game), Array.from({ length: 501 }, () => game));

const box = { cpu: 'i5', gpu: '', ramMb: 16_384, disks: [{ name: 'SSD', gb: 1000 }] };
for (const bad of [{ cpu: null }, { cpu: undefined }, { ramMb: -1 }, { ramMb: 1.5 }, { ramMb: 8192.0 }, { disks: null }, { disks: [['SSD', 1]] }, { disks: [{ name: 'SSD' }] }, { disks: [{ name: 'SSD', gb: -5 }] }, { disks: Array.from({ length: 16 }, () => box.disks[0]) }, { disks: Array.from({ length: 17 }, () => box.disks[0]) }, { extra: 1 }, {}]) values.push({ ...box, ...bad });
const sensors = { gpu: 71, disk: null, volumes: [{ name: 'C:', freeGb: 5, gb: 100 }] };
for (const bad of [{ gpu: undefined }, { gpu: 71.5 }, { gpu: '71' }, { disk: -3 }, { volumes: undefined }, { volumes: [{ name: 'слишком длинное', freeGb: 5, gb: 1 }] }, { volumes: [{ name: 'C:', freeGb: null, gb: 1 }] }, { volumes: Array.from({ length: 27 }, () => sensors.volumes[0]) }, {}]) values.push({ ...sensors, ...bad });

const raws = new Set<string>(['', '{', 'null', '[]', '1', '"pair"', '{}', '{"t":1}', '{"t":"ack","t":"call"}', '{"t":"ack","id":1,"id":2}', '{"t":"ack","id":1e0}', '{"t":"ack","id":5.0}', '{"t":"ack","id":-0.0}', '{"t":"ack","id":9007199254740993}', '{"t":"ack","id":1} ', '\ufeff{"t":"call"}', '{"t":"ack","id":01}', "{'t':'call'}", '{"t":"call",}', '{"t":"call"}{"t":"call"}']);
const samples = Object.values(contract.fromPc);
for (const msg of samples) {
  raws.add(JSON.stringify(msg));
  raws.add(JSON.stringify({ ...msg, extra: { a: 1 } }));
  for (const key of new Set([...Object.keys(msg), ...samples.filter((x) => x.t === msg.t).flatMap(Object.keys), 'acceptRules', 'at', 'error', 'update', 'sound', 'hardware', 'sensors'])) {
    const { [key]: _gone, ...rest } = msg;
    raws.add(JSON.stringify(rest));
    for (const v of values) raws.add(JSON.stringify({ ...msg, [key]: v }));
  }
}
// Снимок экрана — единственное большое поле: предел проверяем только у него
for (const n of [SHOT_MAX, SHOT_MAX + 1]) raws.add(JSON.stringify({ t: 'shot', id: 1, ok: true, data: 'x'.repeat(n) }));
const parse = (raw: string): unknown => {
  try {
    const r = fromPcSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
};
out('from-pc', [...raws].map((raw) => ({ raw, result: parse(raw) })));

/* ---------- Сообщения кассы: настоящий обмен живого зала ---------- */

const toPc = new Set<string>();
const hub = AgentHub.prototype as unknown as { send: (ws: unknown, msg: unknown) => void };
const send = hub.send;
hub.send = function (ws, msg) {
  toPc.add(JSON.stringify(msg));
  send.call(this, ws, msg);
};
const show = await startShow({ port: 0, host: '127.0.0.1' });
const free = show.hall.snapshot().filter((p) => p.online && !p.session && p.status === 'free');
await show.hall.startSession({ pcId: free[0].id, operator: 'Дильшод' });
show.hall.setService(free[1].id, true, 'Дильшод');
await new Promise((r) => setTimeout(r, 1500));
// Чего в живом зале за полторы секунды не случилось: ПИН выхода, обновление, бронь, вызов, список игр
const plain = show.hall.stateFor(free[2].id);
const rare: Array<Partial<PcState>> = [
  { exitPin: { salt: 'c29sdA==', hash: 'aGFzaA==', iter: 100_000 }, muted: true, screenshots: true, cleanup: { accounts: false, apps: false } },
  { update: { version: '1.6.0', size: 81_234_567, sha256: 'ab'.repeat(32), signature: 'c2ln', auto: true }, call: 'wait' },
  { reservation: { guest: 'Бек', from: 1_800_000_000_000, to: 1_800_003_600_000 }, call: 'coming', rulesText: 'Не курить', loginIdleSec: 0, monitorOffMin: 15 },
  { brand: { accent: '#1fa3a3', logo: '0123456789abcdef' } },
  { allowOnly: true, allowedApps: ['C:\\Games\\x.exe'], games: [{ id: 1, name: 'CS2', category: 'Шутеры', kind: 'steam', launch: '730', args: '' }, { id: 2, name: 'Игра', category: '', kind: 'exe', launch: 'D:\\g.exe', args: '-w' }] },
];
await show.stop();
const id = 7;
for (const m of [
  ...rare.map((x) => ({ t: 'state', id, serverTime: 1_800_000_000_000, state: { ...plain, ...x } })),
  { t: 'spent', sessionId: 'S-1', minutes: 5, sum: 1000 },
  { t: 'message', id, text: 'Осталось 5 минут' },
  { t: 'power', id, action: 'reboot' },
  { t: 'power', id, action: 'shutdown' },
  { t: 'volume', id, level: 40 },
  { t: 'shot', id },
  { t: 'result', id, ok: true },
  { t: 'result', id, ok: false, code: 'BAD_PIN', message: 'Неверный ПИН' },
  { t: 'result', id, ok: true, payUrl: 'https://pay.example/x', amount: 20_000, expiresAt: null },
  { t: 'result', id, ok: true, payUrl: 'https://pay.example/x', amount: 20_000, expiresAt: 1_800_000_000_000 },
  { t: 'error', code: 'BAD_KEY', message: 'Компьютер отключён от кассы' },
])
  toPc.add(JSON.stringify(m));
out('to-pc', [...toPc].map((x) => JSON.parse(x)));
console.log(`SEED=${SEED}: деньги — ${billing.length}, с ПК — ${raws.size}, на ПК — ${toPc.size} (виды: ${[...new Set([...toPc].map((x) => JSON.parse(x).t))].join(', ')})`);
process.exit(0);
