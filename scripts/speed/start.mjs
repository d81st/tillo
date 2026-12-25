// Сколько поднимается собранный сервер и как быстро человек видит страницу (учебник, глава 72) — на таком же слабом процессоре, как на хостинге.
//   npm run build -w @tillo/hub && node scripts/speed/start.mjs            запуск: время до «слушаю порт», процессор, память
//   VISIT=1 node scripts/speed/start.mjs                                   ещё и заход: пульт глазами администратора, пустой кеш браузера
// CPU=0.1 — доля ядра (столько же секунд запуска, сколько в журнале Render; 0 — без ограничения; нужен root и cgroup), RUNS — сколько раз,
// RUN — чем запускать сервер (по умолчанию «node dist/index.js»): так же меряется Bun (глава 75).
// HUB — папка apps/hub другой копии проекта, чтобы сравнить «было» и «стало». База tillo_speed создаётся заново в местном PostgreSQL.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setup } from '../e2e/setup.mjs';

const HUB = process.env.HUB ?? fileURLToPath(new URL('../../apps/hub', import.meta.url));
const RUN = process.env.RUN ?? 'node dist/index.js';
const CPU = Number(process.env.CPU ?? 0.1);
const RUNS = Number(process.env.RUNS ?? 3);
const PG = process.env.PG ?? 'postgresql://postgres:postgres@localhost:5432';
const PORT = 4890;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];

const psql = (db, ...sql) => execFileSync('psql', [`${PG}/${db}`, '-qtA', ...sql.flatMap((s) => ['-c', s])], { stdio: ['ignore', 'pipe', 'ignore'] });
psql('postgres', 'DROP DATABASE IF EXISTS tillo_speed WITH (FORCE)', 'CREATE DATABASE tillo_speed');
const env = {
  ...process.env, NODE_ENV: 'production', DATABASE_SSL: 'false', JWT_SECRET: 'speed-secret-speed-secret-speed-secret-1', CORS_ORIGIN: BASE, SUPERADMIN_USERNAME: 'root', SUPERADMIN_PASSWORD: 'root-password-1',
  AUTO_MIGRATE: 'true', DATABASE_URL: `${PG}/tillo_speed`, PORT: String(PORT),
};

const CG = '/sys/fs/cgroup/cpu/tillo_speed';
const limit = (cores) => {
  if (!existsSync(CG)) mkdirSync(CG);
  writeFileSync(`${CG}/cpu.cfs_quota_us`, String(cores ? Math.round(cores * 100_000) : -1));
};
/** Процессор процесса, мс (Linux) */
const cpuOf = (pid) => {
  const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(f[11]) + Number(f[12])) * 10;
};

let child;
process.on('exit', () => child?.kill('SIGKILL'));
async function start() {
  const since = performance.now();
  child = spawn('sh', ['-c', `${CPU ? `echo $$ > ${CG}/cgroup.procs; ` : ''}exec ${RUN}`], { cwd: HUB, env });
  let log = '';
  const up = await new Promise((done) => {
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => ((log = (log + d).slice(-5000)), log.includes('Backend listening') && done(true)));
    child.on('exit', () => done(false));
  });
  // Упавший сервер легко принять за очень быстрый
  if (!up) throw new Error(`сервер не запустился:\n${log.slice(-800)}`);
  return performance.now() - since;
}
const stop = async () => {
  child.kill('SIGKILL');
  await sleep(200);
};

// Таблицы — заранее, хозяином базы; сервер работает ролью приложения, как на сайте (изоляция бизнесов)
execFileSync('node', ['dist/migrate.js'], { cwd: HUB, env, stdio: 'ignore' });
psql('tillo_speed', "ALTER ROLE tillo_app LOGIN PASSWORD 'tillo_app_test'", 'GRANT USAGE ON SCHEMA public TO tillo_app', 'GRANT SELECT ON _migrations TO tillo_app');
env.DATABASE_URL = `postgresql://tillo_app:tillo_app_test@${new URL(PG).host}/tillo_speed`;
limit(0);
await start();
const who = process.env.VISIT ? await setup({ base: BASE }) : null;
await stop();

limit(CPU);
const runs = [];
for (let i = 0; i < RUNS; i++) {
  const ms = await start();
  runs.push({ ms, cpu: cpuOf(child.pid), rss: Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))[1]) / 1024 });
  if (i < RUNS - 1 || !who) await stop();
}
console.log(`запуск: ${(median(runs.map((r) => r.ms)) / 1000).toFixed(1)} с, процессора ${median(runs.map((r) => r.cpu))} мс, память ${Math.round(median(runs.map((r) => r.rss)))} МБ`);

if (who) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
  const browser = await chromium.launch();
  const login = await browser.newContext({ serviceWorkers: 'block' });
  const p = await login.newPage();
  await p.goto(`${BASE}/login`);
  await p.fill('input[autocomplete="username"]', who.admUser);
  await p.fill('input[type=password]', who.admPass);
  await p.keyboard.press('Enter');
  await p.getByText('Требует внимания').first().waitFor({ timeout: 60_000 });
  const storageState = await login.storageState();
  await login.close();
  await sleep(3000);
  const visits = [];
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ storageState, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    let [flying, last, count, bytes] = [0, performance.now(), 0, 0];
    const live = (q) => q.url().includes('/api/live');
    page.on('request', (q) => !live(q) && (flying++, count++));
    const end = async (q) => {
      if (live(q)) return;
      last = performance.now();
      flying--;
      if (q.url().includes('/assets/')) bytes += (await q.sizes().catch(() => ({ responseBodySize: 0 }))).responseBodySize;
    };
    page.on('requestfinished', end);
    page.on('requestfailed', end);
    const [since, cpu] = [performance.now(), cpuOf(child.pid)];
    await page.goto(BASE, { waitUntil: 'commit' });
    await page.getByText('Требует внимания').first().waitFor({ timeout: 60_000 });
    const seen = performance.now() - since;
    while (flying > 0 || performance.now() - last < 500) await sleep(30);
    visits.push({ seen, all: last - since, cpu: cpuOf(child.pid) - cpu, count, kb: bytes / 1024 });
    Object.assign(storageState, await ctx.storageState()); // вход обновляется сам — следующий заход с новым
    await ctx.close();
    await sleep(1500);
  }
  const m = (k) => median(visits.map((v) => v[k]));
  console.log(`заход: видно через ${(m('seen') / 1000).toFixed(1)} с, всё пришло через ${(m('all') / 1000).toFixed(1)} с, процессора сервера ${m('cpu')} мс, запросов ${m('count')}, код и стили ${Math.round(m('kb'))} КБ`);
  await browser.close();
}
await stop();
process.exit(0);
