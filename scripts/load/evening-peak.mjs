// Вечерний пик со сверкой денег (учебник, глава 69): много клубов, у каждого два кассира и владелец с открытым пультом.
//   вход всех разом → продажи, столы, долги → выкатка новой версии посреди продаж → авария сервера → сверка каждой кассы до сума
//   CLUBS=20 SECONDS=30 CPU=0.15 DELAY=1 node scripts/load/evening-peak.mjs
// PEAK — секунд на сам пик, если дольше остальных шагов (долгий прогон: память сервера печатается по ходу).
// CPU — сколько ядра дать серверу (бесплатный Render — 0,15; 0 — без ограничения; нужен root и cgroup), DELAY — мс до базы в одну сторону.
// RUN — чем запускать сервер (по умолчанию «node dist/index.js»), HUB — папка apps/hub другой сборки.
// Сервер поднимает сам — собранный (`npm run build` в apps/hub), база tillo_peak создаётся заново в местном PostgreSQL.
// Клиент ведёт себя как экран: живой канал и перечитывание по темам, ключ повтора, повтор при обрыве, обновление входа при 401.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { setup } from '../e2e/setup.mjs';

const CLUBS = Number(process.env.CLUBS ?? 20);
const SECONDS = Number(process.env.SECONDS ?? 30);
const PEAK = Number(process.env.PEAK ?? SECONDS);
const CPU = Number(process.env.CPU ?? 0.15);
const DELAY = Number(process.env.DELAY ?? 1);
const PG = process.env.PG ?? 'postgresql://postgres:postgres@localhost:5432';
const HUB = process.env.HUB ?? fileURLToPath(new URL('../../apps/hub', import.meta.url));
const [CMD, ...ARGS] = (process.env.RUN ?? 'node dist/index.js').split(' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms) => sleep(ms * (0.5 + Math.random()));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

/* ---------- База, задержка до неё и сервер ---------- */
const psql = (db, ...sql) => execFileSync('psql', [`${PG}/${db}`, '-qtA', ...sql.flatMap((s) => ['-c', s])]).toString();
psql('postgres', 'DROP DATABASE IF EXISTS tillo_peak WITH (FORCE)', 'CREATE DATABASE tillo_peak');
psql('tillo_peak', "ALTER ROLE tillo_app LOGIN PASSWORD 'tillo_app_test'", 'GRANT USAGE ON SCHEMA public TO tillo_app');

/** База на проде — на другом компьютере: каждый запрос ходит туда и обратно */
const pgAt = new URL(PG);
const slowPg = net.createServer((a) => {
  const b = net.connect(Number(pgAt.port || 5432), pgAt.hostname);
  for (const [from, to] of [[a, b], [b, a]]) {
    from.setNoDelay(true);
    from.on('data', (d) => setTimeout(() => !to.destroyed && to.write(d), DELAY));
    from.on('close', () => setTimeout(() => to.destroy(), DELAY));
    from.on('error', () => to.destroy());
  }
});
await new Promise((r) => slowPg.listen(0, '127.0.0.1', r));

const CG = '/sys/fs/cgroup/cpu/tillo_peak';
function limitCpu(pid, cores) {
  if (!CPU) return;
  if (!existsSync(CG)) mkdirSync(CG);
  writeFileSync(`${CG}/cpu.cfs_quota_us`, String(cores ? Math.round(cores * 100_000) : -1));
  writeFileSync(`${CG}/cgroup.procs`, String(pid));
}
const env = {
  ...process.env, NODE_ENV: 'production', DATABASE_SSL: 'false', JWT_SECRET: 'peak-secret-peak-secret-peak-secret-1', CORS_ORIGIN: 'http://127.0.0.1', SUPERADMIN_USERNAME: 'root', SUPERADMIN_PASSWORD: 'root-password-1',
  LOG_LEVEL: 'warn', AUTO_MIGRATE: 'false', DATABASE_URL: `postgresql://tillo_app:tillo_app_test@127.0.0.1:${slowPg.address().port}/tillo_peak`,
};
execFileSync('node', ['dist/migrate.js'], { cwd: HUB, env: { ...env, DATABASE_URL: `${PG}/tillo_peak` } });
let port = 4810;
const serverLog = [];
const started = [];
async function startServer() {
  const at = ++port;
  const child = spawn(CMD, ARGS, { cwd: HUB, env: { ...env, PORT: String(at) } });
  started.push(child);
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => serverLog.push(...d.toString().split('\n').filter((l) => l && !/медленный запрос|"level":30|listening|shutting/.test(l))));
  const base = `http://127.0.0.1:${at}`;
  return { child, base, ready: async () => {
    for (;;) {
      if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return;
      await sleep(100);
    }
  } };
}
let server = await startServer();
// Сценарий упал или остановлен — серверы за собой не оставляем
process.on('exit', () => started.forEach((c) => c.kill('SIGKILL')));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1));
await server.ready();
/** Куда сейчас ведёт адрес сайта: Render переключает его на новую версию, когда та поднялась */
let BASE = server.base;

/* ---------- Экран ---------- */
let phase = 'подготовка';
const lat = new Map();
const note = (kind, ms) => {
  const key = `${phase}|${kind}`;
  (lat.get(key) ?? lat.set(key, []).get(key)).push(ms);
};
const problems = new Map();
const problem = (what) => problems.set(`${phase}: ${what}`, (problems.get(`${phase}: ${what}`) ?? 0) + 1);

class Screen {
  constructor(username, password) {
    Object.assign(this, { username, password, token: null, cookie: '', unsure: new Map(), etags: new Map(), stop: false, lastId: null, busy: new Set(), again: new Set() });
  }
  async send(path, input, key) {
    const body = JSON.stringify({ json: input ?? {} });
    const sig = path + body;
    // У каждого клуба свой адрес в интернете: ограничитель входа считает попытки по нему
    const headers = { 'content-type': 'application/json', 'x-forwarded-for': this.ip };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (this.cookie) headers.cookie = this.cookie;
    if (key) headers['idempotency-key'] = key;
    if (this.etags.has(sig)) headers['if-none-match'] = this.etags.get(sig);
    const r = await fetch(`${BASE}/api/rpc/${path}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(60_000) });
    const set = r.headers.get('set-cookie');
    if (set?.startsWith('refresh') || set?.includes('/api/rpc/auth')) this.cookie = set.split(';')[0];
    if (r.ok && r.headers.get('etag') && r.headers.get('x-tillo-read') === '1') this.etags.set(sig, r.headers.get('etag'));
    return { status: r.status, text: await r.text() };
  }
  /** Как rpcFetch экрана: ключ повтора, две попытки при обрыве, обновление входа; ответ не дошёл — тот же ключ при следующем нажатии */
  async call(path, input, kind = 'чтение') {
    const sig = path + JSON.stringify(input ?? {});
    const key = this.token ? (this.unsure.get(sig) ?? randomUUID()) : undefined;
    const t0 = performance.now();
    let r;
    for (let i = 0; ; i++) {
      try {
        r = await this.send(path, input, key);
        break;
      } catch (e) {
        if (i >= 2) {
          if (key) this.unsure.set(sig, key);
          note(kind, performance.now() - t0);
          throw Object.assign(new Error(`нет ответа: ${e.cause?.code ?? e.name}`), { offline: true });
        }
        await sleep([500, 1500][i]);
      }
    }
    if (r.status === 401 && !path.startsWith('auth/')) {
      await this.refresh();
      r = await this.send(path, input, key);
    }
    note(kind, performance.now() - t0);
    const data = r.text ? JSON.parse(r.text) : {};
    // Итог неизвестен только у «ещё идёт»: операция могла пройти
    if (data.json?.data?.code !== 'IDEMPOTENCY_IN_PROGRESS') this.unsure.delete(sig);
    else if (key) this.unsure.set(sig, key);
    if (r.status >= 500) problem(`${r.status} ${path}`);
    if (r.status >= 300 && r.status !== 304) throw Object.assign(new Error(`${path} → ${r.status} ${data.json?.data?.error ?? data.error ?? data.json?.message ?? ''}`), { status: r.status, code: data.json?.data?.code });
    return data.json;
  }
  async login() {
    this.token = (await this.call('auth/login', { username: this.username, password: this.password }, 'вход')).token;
  }
  /** Одно на вкладку, как refreshToken экрана: второе обновление той же кукой сервер отклоняет (REFRESH_RACE) */
  refresh() {
    return (this.refreshing ??= this.renew().finally(() => (this.refreshing = null)));
  }
  async renew() {
    const r = await this.send('auth/refresh', {});
    if (r.status !== 200) return problem(`обновление входа ${r.status} ${JSON.parse(r.text || '{}').json?.data?.code ?? ''}`.trim());
    this.token = JSON.parse(r.text).json.token;
  }
  /** Прочитать то, что на экране; пришла перемена во время чтения — ещё раз после него */
  async read(path, input) {
    const k = path + JSON.stringify(input ?? {});
    if (this.busy.has(k)) return void this.again.add(k);
    this.busy.add(k);
    try {
      do {
        this.again.delete(k);
        await this.call(path, input).catch((e) => e.offline || problem(e.message.slice(0, 90)));
      } while (this.again.has(k) && !this.stop);
    } finally {
      this.busy.delete(k);
    }
  }
  screen() {
    return Promise.all([['reports/summary'], ['reports/activity', {}], ['club/stations/list'], ...(this.boss ? [['debts/calls']] : []), ['pult/announcements/list'], ['shifts/current']].map(([p, i]) => this.read(p, i)));
  }
  /** Живой канал: темы пришли — перечитать своё */
  async live() {
    const pauses = [1000, 2000, 5000, 10_000, 30_000];
    let attempt = 0;
    while (!this.stop) {
      try {
        const headers = { authorization: `Bearer ${this.token}`, ...(this.lastId ? { 'last-event-id': this.lastId } : {}) };
        this.ctl = new AbortController();
        const r = await fetch(`${BASE}/api/live`, { headers, signal: this.ctl.signal });
        if (r.status === 401) await this.refresh();
        if (!r.ok) throw new Error(String(r.status));
        attempt = 0;
        let buf = '';
        for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
          buf += chunk;
          for (let i; (i = buf.indexOf('\n\n')) >= 0; ) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const id = /^id: (.*)$/m.exec(block)?.[1];
            if (id) this.lastId = id;
            if (/^event: reset/m.test(block)) void this.screen();
            else if (/^event: change/m.test(block)) {
              const topics = JSON.parse(/^data: (.*)$/m.exec(block)[1]).topics;
              void this.read('reports/activity', {});
              void this.read('shifts/current');
              void this.read('reports/summary');
              if (topics.includes('sessions') || topics.includes('sales')) void this.read('club/stations/list');
              if (this.boss && topics.includes('debts')) void this.read('debts/calls');
            }
          }
        }
        if (LIVE_JITTER) await sleep(Math.random() * LIVE_JITTER);
      } catch {
        if (this.stop) return;
        const p = pauses[Math.min(attempt++, 4)];
        await sleep(LIVE_JITTER ? p * (0.5 + Math.random()) : p);
      }
    }
  }
}
/** Как у экрана: разброс переподключений после обрыва, мс (0 — все сразу, как было до главы 69) */
const LIVE_JITTER = Number(process.env.LIVE_JITTER ?? 3000);

/* ---------- Клуб и его бухгалтерия ---------- */
console.log(`Готовлю ${CLUBS} клубов…`);
const clubs = [];
let clubNo = 1;
for (let i = 0; i < CLUBS; i += 5) {
  clubs.push(...(await Promise.all(Array.from({ length: Math.min(5, CLUBS - i) }, async () => {
    const s = await setup({ base: BASE });
    const tills = [new Screen(s.opUser, s.opPass), new Screen(s.admUser, s.admPass)];
    const owner = new Screen(s.ownerUser, s.ownerPass);
    tills[1].boss = owner.boss = true;
    for (const x of [...tills, owner]) x.ip = `10.0.${clubNo >> 8}.${clubNo & 255}`;
    clubNo++;
    return { s, tills, owner, cash: 100_000, card: 0, revenue: 0, table: null, unsure: 0 };
  }))));
}
psql('tillo_peak', 'UPDATE products SET stock_qty = 100000');
const screens = clubs.flatMap((c) => [...c.tills, c.owner]);

/** Нажал — и жми, пока не узнаешь, чем кончилось: тот же ключ, операция не пройдёт дважды */
async function press(c, till, path, input) {
  for (let i = 0; i < 25; i++) {
    try {
      return await till.call(path, input, 'касса');
    } catch (e) {
      if (e.code === 'IDEMPOTENCY_APPLIED') {
        problem('касса: «прошла, ответ потерялся»');
        return {};
      }
      if (!e.offline && e.code !== 'IDEMPOTENCY_IN_PROGRESS') throw e;
      problem(e.offline ? 'касса: ответ не дошёл, нажали ещё раз' : 'касса: «ещё выполняется»');
      await sleep(2000);
    }
  }
  c.unsure++;
  problem('касса: так и не узнали, прошла ли операция');
  return null;
}
async function trade(c, till) {
  while (!till.stop) {
    await jitter(6000);
    if (till.stop) return;
    const method = pick(['cash', 'card']);
    const take = (n) => (method === 'cash' ? (c.cash += n) : (c.card += n));
    try {
      const what = Math.random();
      if (what < 0.65) {
        const qty = 1 + Math.floor(Math.random() * 3);
        if (await press(c, till, 'sales/create', { items: [{ productId: c.s.productId, qty }], settlement: { payments: [{ method, amount: qty * 10_000 }] } })) {
          take(qty * 10_000);
          c.revenue += qty * 10_000;
        }
      } else if (what < 0.75) {
        const amount = 1000 + Math.floor(Math.random() * 5000);
        if (await press(c, c.tills[1], 'expenses/create', { amount, category: 'other', paymentMethod: 'cash', comment: '' })) c.cash -= amount;
      } else if (till === c.tills[0]) {
        // Стол ведёт один кассир: старт, потом закрыть с оплатой
        if (!c.table) c.table = (await press(c, till, 'club/sessions/start', { stationId: c.s.stationId, mode: 'time', minutes: 60 }))?.id ?? null;
        else {
          const x = await press(c, till, 'club/sessions/close', { id: c.table, payRest: method });
          c.table = null;
          if (x) {
            take(60_000);
            c.revenue += 60_000;
          }
        }
      }
    } catch (e) {
      problem(`касса: отказ ${e.message.slice(0, 110)}`);
    }
  }
}

/* ---------- Вечер ---------- */
const cpuOf = (pid) => {
  try {
    const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ');
    return (Number(f[13]) + Number(f[14])) / 100;
  } catch {
    return 0;
  }
};
const memOf = (pid) => {
  try {
    return Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024);
  } catch {
    return 0;
  }
};
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
async function step(name, run) {
  phase = name;
  const [t0, cpu0, pid] = [Date.now(), cpuOf(server.child.pid), server.child.pid];
  await run();
  const secs = (Date.now() - t0) / 1000;
  const rows = [...lat].filter(([k]) => k.startsWith(`${name}|`));
  const n = rows.reduce((s, [, v]) => s + v.length, 0);
  console.log(`\n${name}: ${secs.toFixed(1)} с, запросов ${n} (${(n / secs).toFixed(1)}/с)${pid === server.child.pid ? `, процессор ${((cpuOf(pid) - cpu0) / secs).toFixed(2)} ядра, ${(((cpuOf(pid) - cpu0) * 1000) / Math.max(1, n)).toFixed(1)} мс на запрос` : ''}, память ${memOf(server.child.pid)} МБ`);
  for (const [k, v] of rows) console.log(`  ${k.split('|')[1].padEnd(8)} ${String(v.length).padStart(5)}  обычно ${q(v, 0.5).toFixed(0)} мс, 95% — до ${q(v, 0.95).toFixed(0)}, хуже всего ${q(v, 1).toFixed(0)}`);
}

limitCpu(server.child.pid, CPU);
await step('вход всех разом', async () => {
  await Promise.all(screens.map((s) => s.login()));
  await Promise.all(clubs.map((c) => c.tills[0].call('shifts/open', { cashStart: 100_000 }, 'касса')));
  for (const s of screens) void s.live();
  await Promise.all(screens.map((s) => s.screen()));
});
const working = clubs.flatMap((c) => c.tills.map((t) => trade(c, t)));
const memory = [];
await step('пик', async () => {
  for (let i = 0; i < 12; i++) {
    await sleep((PEAK * 1000) / 12);
    memory.push(memOf(server.child.pid));
  }
});
if (PEAK > SECONDS) console.log(`  память по ходу, МБ: ${memory.join(' ')}`);
await step('выкатка', async () => {
  // Как на Render: новая версия поднимается рядом, адрес переключается, старой — SIGTERM
  const old = server;
  const next = await startServer();
  limitCpu(next.child.pid, CPU);
  await next.ready();
  [server, BASE] = [next, next.base];
  const t0 = Date.now();
  const code = new Promise((r) => old.child.once('exit', r));
  old.child.kill('SIGTERM');
  console.log(`\n  старая версия остановилась за ${(await code, Date.now() - t0)} мс, код ${await code}`);
  await sleep(SECONDS * 1000);
});
await step('авария', async () => {
  server.child.kill('SIGKILL');
  const next = await startServer();
  limitCpu(next.child.pid, CPU);
  [server, BASE] = [next, next.base];
  await next.ready();
  await sleep(SECONDS * 1000);
});
phase = 'сверка';
for (const c of clubs) for (const t of c.tills) t.stop = true;
await Promise.all(working);
limitCpu(server.child.pid, 0);
for (const s of screens) {
  s.stop = true;
  s.ctl?.abort();
}
let wrong = 0;
for (const c of clubs) {
  const s = (await c.owner.call('shifts/current')).shift;
  const diff = [['наличные', s.expectedCash, c.cash], ['карта', s.card.totalIn, c.card], ['выручка', s.revenue, c.revenue]].filter(([, got, want]) => got !== want);
  if (!diff.length) continue;
  wrong++;
  console.log(`✗ ${c.s.business.name}: ${diff.map(([w, g, x]) => `${w} — сервер ${g}, на деле ${x} (${g - x})`).join('; ')}; неизвестных операций ${c.unsure}`);
}
console.log(`\nСверка: ${CLUBS - wrong} из ${CLUBS} касс сошлись до сума, продаж и столов на ${clubs.reduce((s, c) => s + c.revenue, 0).toLocaleString('ru-RU')} сум`);
if (problems.size) console.log(`\nЧто видели люди:\n${[...problems].map(([k, n]) => `  ${n} × ${k}`).join('\n')}`);
if (serverLog.length) console.log(`\nЖурнал сервера (${serverLog.length}):\n${[...new Set(serverLog.map((l) => l.slice(0, 200)))].slice(0, 15).join('\n')}`);
server.child.kill('SIGTERM');
slowPg.close();
await sleep(1500);
process.exit(wrong ? 1 : 0);
