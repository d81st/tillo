// Обмен касс ПК-клуба с сайтом: сколько запросов, подключений и времени сервера он стоит и как быстро деньги гостя
// доходят до баланса — обычными запросами и через постоянное подключение (учебник, глава 42). Кассы настоящие
// (apps/hall/src/cloud.ts), сайт — собранный сервер на пробной базе; между ними счётчик подключений.
//   cd apps/hall && BASE=http://127.0.0.1:3100 SERVER_PID=<pid> node --import tsx ../../scripts/load/kassa.ts
// KASSAS=10 SECONDS=60 — сколько касс и сколько секунд на каждый способ; на сервере нужен вход root (как у peak.mjs).
import { readFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo } from 'node:net';
import { Cloud } from '../../apps/hall/src/cloud.js';
import { Db } from '../../apps/hall/src/db.js';
import { Hall } from '../../apps/hall/src/hall.js';
// @ts-expect-error — общая подготовка бизнеса без типов
import { setup } from '../e2e/setup.mjs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3100';
const KASSAS = Number(process.env.KASSAS ?? 10);
const SECONDS = Number(process.env.SECONDS ?? 60);
const PID = process.env.SERVER_PID;
const PCS = 40;

const cpuMs = () => {
  if (!PID) return 0;
  const f = readFileSync(`/proc/${PID}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(f[11]) + Number(f[12])) * 10;
};
const fn = async (path: string, input: unknown, token: string) => {
  const r = await fetch(`${BASE}/api/rpc/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ json: input }) });
  const data = (await r.json()) as { json: any };
  if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(data)}`);
  return data.json;
};

let connections = 0;
let bytes = 0;
const target = new URL(BASE);
const proxy = createServer((a) => {
  connections++;
  const b = connect(Number(target.port), target.hostname);
  a.on('data', (c) => (bytes += c.length));
  b.on('data', (c) => (bytes += c.length));
  a.pipe(b).pipe(a);
  a.on('error', () => b.destroy());
  b.on('error', () => a.destroy());
});
await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

/** Касса с залом на 40 ПК: сессии начинаются и кончаются, раз в 20 секунд гость платит по QR */
async function club(live: boolean) {
  const s = await setup({ base: BASE });
  const token = s.ownerToken as string;
  await fn('settings/saveModules', { modules: ['pchall', 'bar'] }, token);
  await fn('payments/integrations/save', { kind: 'online', provider: 'test' }, token);
  const { code } = await fn('pchall/apps/create', { name: 'Касса' }, token);
  const db = new Db(':memory:');
  const hall = new Hall(db, { tzOffsetMin: 300 });
  hall.attach({ isOnline: () => true, push: async () => true, drop: () => {} });
  hall.setTariff({ hourlyRate: 12_000 });
  const pcs = Array.from({ length: PCS }, (_, i) => hall.addPc({ name: `ПК ${i + 1}`, zone: 'Общий' }).id);
  hall.openShift({ cashStart: 0, operator: 'Кассир' });
  const guest = hall.guests.add({ name: 'Гость' });
  const cloud = new Cloud(db, hall, { url, live, version: '0.1.0', machine: 'KASSA' });
  await cloud.pair(code);
  return { hall, db, pcs, guest, cloud };
}

async function run(live: boolean) {
  const clubs = [];
  for (let i = 0; i < KASSAS; i++) clubs.push(await club(live));
  for (const c of clubs) c.cloud.start();
  await new Promise((r) => setTimeout(r, 3000));
  connections = bytes = 0;
  const cpu0 = cpuMs();
  const waits: number[] = [];
  const timers: NodeJS.Timeout[] = [];
  const paying: Array<Promise<void>> = [];
  clubs.forEach((c, n) => {
    let i = 0;
    // Посадка или уход — раз в 5 секунд на зал: вечерний пик
    timers.push(
      setInterval(() => {
        const pc = c.pcs[i++ % 5];
        const open = c.hall.snapshot().find((p) => p.id === pc)?.session;
        const purchase = { mode: 'time' as const, minutes: 60 };
        void (open ? c.hall.stopSession(open.id, { operator: 'Кассир' }) : c.hall.startSession({ pcId: pc, purchase, payment: { cash: c.hall.quote('Общий', purchase).amount }, operator: 'Кассир' })).catch((e: Error) => console.error(e.message));
      }, 5000),
    );
    const pay = async () => {
      const t = await c.cloud.createOnlineTopup(c.guest.id, 10_000, 'Кассир');
      // Гость достаёт телефон и платит через 7 секунд; экран кассы с QR спрашивает кассу раз в 3 секунды
      const screen = setInterval(() => void c.cloud.checkOnlineTopup(t.id).catch(() => {}), 3000);
      await new Promise((r) => setTimeout(r, 7000 + n * 130));
      const before = c.hall.guests.get(c.guest.id).balance;
      const t0 = performance.now();
      const r = await fetch(`${BASE}/api/public/pay/test/${t.payUrl.split('/pay/test/')[1]}/pay`, { method: 'POST' });
      if (!r.ok) throw new Error(`оплата: ${r.status}`);
      while (c.hall.guests.get(c.guest.id).balance === before && performance.now() - t0 < 30_000) await new Promise((x) => setTimeout(x, 10));
      waits.push(performance.now() - t0);
      clearInterval(screen);
    };
    const next = () => paying.push(pay().catch((e: Error) => console.error(e.message)) as Promise<void>);
    next();
    timers.push(setInterval(next, 20_000));
  });
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  timers.forEach(clearInterval);
  const out = { connections, kb: Math.round(bytes / 1024), cpu: cpuMs() - cpu0 };
  await Promise.all(paying);
  for (const c of clubs) {
    await c.cloud.stop();
    c.db.close();
  }
  waits.sort((a, b) => a - b);
  const per = (n: number) => (n / KASSAS / (SECONDS / 60)).toFixed(1);
  console.log(
    `${live ? 'постоянное подключение' : 'обычные запросы       '}  на кассу в минуту: подключений ${per(out.connections)}, ${per(out.kb)} КБ, процессор сервера ${per(out.cpu)} мс;  оплата → баланс: обычно ${Math.round(waits[waits.length >> 1])} мс, худшее ${Math.round(waits.at(-1)!)} мс (${waits.length})`,
  );
}
await run(false);
await run(true);
process.exit(0);
