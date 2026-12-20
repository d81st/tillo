// Нагрузка вечернего пика: N клубов, у каждого два кассира и владелец держат пульт открытым (запросы — как у настоящего экрана:
// сводка и столы каждые 10 с, лента событий раз в 20 с), кассиры продают бар и меняют столы.
//   CLUBS=30 SECONDS=120 BASE=http://localhost:3100 SERVER_PID=<pid сервера> node scripts/load/peak.mjs
// Выводит задержки по адресам (p50/p95/p99), число ошибок и сколько процессорного времени сервер тратит на запрос —
// по нему считается, сколько запросов в секунду выдерживает слабый тариф (бесплатный Render — около 0,1 процессора).
import { readFileSync } from 'node:fs';
import { setup } from '../e2e/setup.mjs';
const BASE = process.env.BASE ?? 'http://localhost:3100';
const CLUBS = Number(process.env.CLUBS ?? 20);
const SECONDS = Number(process.env.SECONDS ?? 90);
const PID = process.env.SERVER_PID;
const lat = new Map();
let errors = 0;
let total = 0;
const cpuSec = () => {
  if (!PID) return 0;
  const f = readFileSync(`/proc/${PID}/stat`, 'utf8').split(' ');
  return (Number(f[13]) + Number(f[14])) / 100;
};
async function req(token, method, path, body, label) {
  const t0 = performance.now();
  try {
    const r = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    if (r.status >= 500 || r.status === 429) errors++;
    else if (r.status >= 400 && method === 'GET') errors++;
    const key = `${method} ${label ?? path}`;
    (lat.get(key) ?? lat.set(key, []).get(key)).push(performance.now() - t0);
    total++;
    return { status: r.status, json: async () => JSON.parse(text) };
  } catch {
    errors++;
    return null;
  }
}
/** Серверная функция: POST /api/rpc/<путь> с входом в обёртке oRPC; в задержках — как «fn <путь>» */
async function fn(token, path, input) {
  const r = await req(token, 'POST', `/rpc/${path}`, { json: input ?? {} }, `fn ${path}`);
  return r && { status: r.status, json: async () => (await r.json()).json };
}
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];

console.log(`Готовлю ${CLUBS} клубов…`);
const clubs = [];
for (let i = 0; i < CLUBS; i++) {
  const s = await setup({ base: BASE });
  const login = async (u, p) => (await (await fn('', 'auth/login', { username: u, password: p })).json()).token;
  const op = await login(s.opUser, s.opPass);
  const adm = await login(s.admUser, s.admPass);
  await fn(op, 'shifts/open', { cashStart: 100000 });
  const sess = await (await fn(op, 'club/sessions/start', { stationId: s.stationId }))?.json();
  clubs.push({ s, op, adm, owner: s.ownerToken, session: sess?.id });
}
console.log(`Нагрузка ${SECONDS} с…`);
lat.clear();
total = 0;
errors = 0;
const stop = Date.now() + SECONDS * 1000;
const cpu0 = cpuSec();
const t0 = Date.now();
const loops = [];
const jitter = (ms) => new Promise((r) => setTimeout(r, ms * (0.7 + Math.random() * 0.6)));
for (const c of clubs) {
  for (const token of [c.op, c.adm, c.owner]) {
    loops.push((async () => {
      await jitter(Math.random() * 10000);
      let n = 0;
      while (Date.now() < stop) {
        await req(token, 'GET', '/summary');
        await fn(token, 'club/stations/list');
        if (n % 2 === 0) await req(token, 'GET', '/reports/activity?limit=12', undefined, '/reports/activity');
        n++;
        await jitter(10000);
      }
    })());
  }
  loops.push((async () => {
    await jitter(Math.random() * 20000);
    while (Date.now() < stop) {
      await req(c.op, 'POST', '/sales', { items: [{ productId: c.s.productId, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 10000 }] } }, '/sales');
      await fn(c.op, 'club/sessions/preview', { id: c.session });
      await jitter(20000);
    }
  })());
}
await Promise.all(loops);
const secs = (Date.now() - t0) / 1000;
const cpu = cpuSec() - cpu0;
console.log(`\nКлубов ${CLUBS}, терминалов ${CLUBS * 3}, запросов ${total} за ${secs.toFixed(0)} с (${(total / secs).toFixed(1)} в секунду), ошибок ${errors}`);
console.log('адрес'.padEnd(36), 'n'.padStart(6), 'p50'.padStart(7), 'p95'.padStart(7), 'p99'.padStart(7), 'мс');
for (const [k, v] of [...lat.entries()].sort()) console.log(k.padEnd(36), String(v.length).padStart(6), q(v, 0.5).toFixed(0).padStart(7), q(v, 0.95).toFixed(0).padStart(7), q(v, 0.99).toFixed(0).padStart(7));
if (PID) {
  const per = (cpu / total) * 1000;
  console.log(`\nПроцессорное время сервера: ${cpu.toFixed(1)} с на ${total} запросов = ${per.toFixed(1)} мс на запрос`);
  console.log(`При 0,1 процессора (бесплатный Render) — около ${(100 / per).toFixed(0)} запросов в секунду; при 0,5 — ${(500 / per).toFixed(0)}; при 1 — ${(1000 / per).toFixed(0)}`);
  console.log(`Один клуб с тремя открытыми терминалами даёт примерно ${(total / secs / CLUBS).toFixed(2)} запроса в секунду`);
}
process.exit(0);
