// «Луза» целиком на своём компьютере: чистая база, ядро Tillo, клуб с вечером в разгаре и сам сайт.
//   npm run build && npm run demo      (нужен PostgreSQL: DEMO_DB=postgresql://postgres:postgres@localhost:5432)
// База luza_demo каждый раз создаётся заново. Прод не участвует.
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
const HUB = join(ROOT, 'apps/hub');
const DB = process.env.DEMO_DB ?? 'postgresql://postgres:postgres@localhost:5432';
const CORE = 'http://127.0.0.1:4790';
const PORT = process.env.PORT ?? '4800';
const psql = (db, ...sql) => execFileSync('psql', [`${DB}/${db}`, '-qv', 'ON_ERROR_STOP=1', ...sql.flatMap((s) => ['-c', s])], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PGOPTIONS: '-c client_min_messages=error' } });

psql('postgres', 'DROP DATABASE IF EXISTS luza_demo', 'CREATE DATABASE luza_demo');
// Как на проде: ядро ходит в базу ролью без привилегий, иначе защита строк не действует
psql('luza_demo', "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN CREATE ROLE tillo_app LOGIN; END IF; END $$", "ALTER ROLE tillo_app LOGIN PASSWORD 'tillo_app_test'", 'GRANT USAGE ON SCHEMA public TO tillo_app');
const app = new URL(`${DB}/luza_demo`);
app.username = 'tillo_app';
app.password = 'tillo_app_test';
const env = { ...process.env, DATABASE_SSL: 'false', JWT_SECRET: 'demo-secret-demo-secret-demo-secret-1', SUPERADMIN_USERNAME: 'root', SUPERADMIN_PASSWORD: 'root-password-1', PORT: '4790', LOG_LEVEL: 'warn' };
execFileSync('node', ['--import', 'tsx', 'src/db/migrate.ts'], { cwd: HUB, env: { ...env, DATABASE_URL: `${DB}/luza_demo` }, stdio: ['ignore', 'ignore', 'inherit'] });
const core = spawn('node', ['--import', 'tsx', 'src/index.ts'], { cwd: HUB, env: { ...env, DATABASE_URL: app.toString(), AUTO_MIGRATE: 'false' }, stdio: ['ignore', 'ignore', 'inherit'] });
let web;
const stop = () => (core.kill(), web?.kill(), process.exit());
process.on('SIGINT', stop).on('SIGTERM', stop);

for (let i = 0; ; i++) {
  if (await fetch(`${CORE}/api/health`).then((r) => r.ok, () => false)) break;
  if (i > 60) throw new Error('ядро не поднялось');
  await new Promise((r) => setTimeout(r, 500));
}
const rpc = async (path, input, token) => {
  const r = await fetch(`${CORE}/api/rpc/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ json: input ?? {} }) });
  const d = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(d.json?.data ?? d)}`);
  return d.json;
};

// Клуб заводится так же, как настоящий: администратор системы → владелец → сотрудники → ключ для сайта
const root = (await rpc('auth/login', { username: 'root', password: 'root-password-1' })).token;
const biz = await rpc('platform/createBusiness', { name: 'Луза', ownerUsername: 'luza', ownerFullName: 'Рустам' }, root);
await rpc('platform/billing/setAccess', { businessId: biz.id, free: true }, root);
await rpc('platform/setExtra', { id: biz.id, extra: 'api', on: true }, root);
const first = (await rpc('auth/login', { username: 'luza', password: biz.owner.tempPassword })).token;
await rpc('auth/changePassword', { currentPassword: biz.owner.tempPassword, newPassword: 'luza-owner-1' }, first);
const owner = (await rpc('auth/login', { username: 'luza', password: 'luza-owner-1' })).token;
await rpc('settings/onboarding', { name: 'Луза', modules: ['stations', 'bookings', 'bar', 'shifts', 'debts'] }, owner);
await rpc('settings/saveBusiness', { name: 'Луза', phone: '+998901112233', address: 'Ташкент, улица Примерная, 8', openTime: '12:00', closeTime: '03:00' }, owner);
const tables = [];
for (const [name, zone, icon, hourlyRate] of [
  ...[1, 2, 3, 4].map((n) => [`Стол ${n}`, 'Пул', 'billiard', 40_000]),
  ...[5, 6].map((n) => [`Стол ${n}`, 'Русский бильярд', 'billiard', 50_000]),
  ...[7, 8, 9, 10].map((n) => [`Приставка ${n}`, 'PlayStation 5', 'gamepad', 30_000]),
]) tables.push((await rpc('club/stations/save', { name, zone, icon, hourlyRate, sortOrder: tables.length }, owner)).id);
await rpc('settings/ratePlans/save', { name: 'Днём дешевле', zone: 'Пул', stationId: null, startsAt: '12:00', endsAt: '17:00', daysMask: 31, hourlyRate: 28_000, priority: 1, isActive: true }, owner);
await rpc('settings/packages/save', { name: 'Ночь до закрытия', zone: 'PlayStation 5', kind: 'until', untilTime: '03:00', price: 90_000, availableFrom: '22:00', availableTo: '01:00', isActive: true }, owner);
const goods = [];
for (const [name, price] of [['Чай чёрный', 8_000], ['Кофе', 15_000], ['Кола 0,5', 12_000], ['Вода', 5_000], ['Чипсы', 14_000], ['Лагман', 38_000], ['Хот-дог', 22_000], ['Орешки', 16_000]])
  goods.push((await rpc('products/save', { name, price, category: 'Бар', costPrice: Math.round(price / 2), stockQty: 60, trackStock: true }, owner)).id);
await rpc('users/create', { username: 'nodira', password: 'nodira-pass-1', fullName: 'Нодира', role: 'operator' }, owner);
// «Сайт» умеет только записывать брони: украдут ключ — деньги и смену им не тронуть
const siteUser = await rpc('users/create', { username: 'luza-site', password: 'site-pass-12', fullName: 'Сайт', role: 'operator', permissions: ['bookings.manage'] }, owner);
const { token: key } = await rpc('api/create', { name: 'Сайт клуба', userId: siteUser.id, days: null }, owner);

const cashier = (await rpc('auth/login', { username: 'nodira', password: 'nodira-pass-1' })).token;
await rpc('shifts/open', { cashStart: 200_000 }, cashier);
const play = (i, o) => rpc('club/sessions/start', { stationId: tables[i], ...o }, cashier);
await play(1, { mode: 'time', minutes: 120, customerName: 'Азиз' });
const s = await play(4, { mode: 'unlimited' });
await play(7, { mode: 'time', minutes: 60 });
await rpc('sales/create', { items: [{ productId: goods[0], qty: 2 }], ref: { type: 'session', id: s.id } }, cashier);
// Вечер уже идёт: гости сели раньше, чем мы запустили показ
psql('luza_demo', "UPDATE shifts SET opened_at = opened_at - interval '3 hours'", `UPDATE sessions SET started_at = started_at - (CASE station_id WHEN ${tables[7]} THEN 65 WHEN ${tables[4]} THEN 95 ELSE 70 END) * interval '1 minute'`);
const soon = new Date(Math.ceil((Date.now() + 40 * 60_000) / 1_800_000) * 1_800_000).toISOString();
await rpc('club/bookings/save', { stationId: tables[2], startsAt: soon, minutes: 120, customerName: 'Дильшод', phone: '+998935554433' }, cashier).catch((e) => console.log(e.message));

web = spawn('node', ['server/main.ts'], { cwd: import.meta.dirname, env: { ...process.env, TILLO_URL: CORE, TILLO_KEY: key, PORT }, stdio: 'inherit' });
console.log(`Гостям: http://localhost:${PORT}   Касса: http://localhost:${PORT}/smena — nodira / nodira-pass-1\nTillo клуба: ${CORE} — luza / luza-owner-1`);
