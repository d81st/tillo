import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { unknownFields, type Contract } from '../../../packages/contract/src/index.js';
import { Cloud, type CloudOptions } from './cloud.js';
import { Db } from './db.js';
import { Hall } from './hall.js';

/**
 * Постоянное подключение кассы к сайту (глава 42) — на подставном сайте: одни и те же ответы обычным запросом и через
 * подключение, поэтому видно, каким путём пошёл каждый вызов. Настоящий сайт проверяет apps/hub/src/api-tests/pchall.ts.
 */
const contract: Contract = JSON.parse(readFileSync(fileURLToPath(new URL('../../../contracts/club-app.json', import.meta.url)), 'utf8'));
const KEY = 'key-'.padEnd(43, 'a');

async function setup(o: { sockets?: boolean; opts?: CloudOptions } = {}) {
  const calls: string[] = [];
  const topup = { id: 700, guestExtId: '', amount: 20_000, status: 'pending', applied: false };
  const site = { sockets: o.sockets ?? true, revoked: false, silent: false, paid: 0, topup, upgrades: 0 };
  const news = () => ({ online: { on: true, provider: 'test', title: 'Тест', test: true }, pricesVersion: 0, productsHash: 'нет', staffHash: 'нет', onlineTopupsPaid: topup.status === 'paid' && !topup.applied ? 1 : 0 });
  const answer = (method: string, path: string, body: any): { status: number; data: unknown } => {
    if (path === '/pair') return { status: 200, data: { key: KEY, app: { id: 1, name: 'Зал', businessName: 'Arena' } } };
    if (site.revoked) return { status: 401, data: { code: 'APP_REVOKED', error: 'отключено' } };
    const view = () => ({ ...topup, payUrl: 'https://pay.example/x', expiresAt: new Date(Date.now() + 900_000).toISOString(), test: true });
    if (path === '/heartbeat') return { status: 200, data: { ok: true, serverTime: new Date().toISOString(), ...news() } };
    if (path === '/online-topups' && method === 'POST') {
      topup.guestExtId = body.guestExtId;
      return { status: 201, data: view() };
    }
    if (path === '/online-topups') return { status: 200, data: { topups: topup.status === 'paid' && !topup.applied ? [view()] : [] } };
    if (path === '/online-topups/700/applied') topup.applied = true;
    if (path === '/online-topups/700') return { status: 200, data: view() };
    if (path === '/topups') return { status: 200, data: { accepted: body.topups.map((t: any) => t.extId) } };
    return { status: 200, data: { products: [], staff: [], guests: [] } };
  };
  const server: Server = createServer((req, res) => {
    let text = '';
    req.on('data', (c) => (text += c)).on('end', () => {
      const path = req.url!.replace('/api/club-app', '');
      calls.push(`http ${req.method} ${path}`);
      const { status, data } = answer(req.method!, path, text ? JSON.parse(text) : {});
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    site.upgrades++;
    if (!site.sockets || req.headers['x-app-key'] !== KEY || req.url !== '/api/club-app/live') return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (raw) => {
        const f = JSON.parse(String(raw));
        calls.push(`ws ${f.method} ${f.path}`);
        if (!site.silent) ws.send(JSON.stringify({ id: f.id, ...answer(f.method, f.path, f.body) }));
      });
      push(ws);
    });
  });
  const push = (ws: WebSocket, extra = {}) => {
    const msg = { t: 'news', ...news(), ...extra };
    if (!('credit' in extra)) assert.deepEqual(unknownFields(contract['WS /live'].response!, msg), [], 'сайт таких меток не присылает');
    ws.send(JSON.stringify(msg));
  };
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const db = new Db(':memory:');
  const hall = new Hall(db, { tzOffsetMin: 300 });
  hall.attach({ isOnline: () => true, push: async () => true, drop: () => {} });
  hall.addPc({ name: 'ПК 1', zone: 'Общий' });
  hall.openShift({ cashStart: 0, operator: 'Дильшод' });
  const cloud = new Cloud(db, hall, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 400, ...o.opts });
  await cloud.pair('123456');
  cleanup.push(async () => {
    await cloud.stop();
    for (const ws of wss.clients) ws.terminate();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    db.close();
  });
  return { site, cloud, hall, calls, pushAll: (extra = {}) => wss.clients.forEach((ws) => push(ws, extra)), sockets: wss.clients };
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
});
async function until(what: string, ok: () => boolean) {
  for (let i = 0; i < 150; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`не дождались: ${what}`);
}

test('подключились — обмен идёт через подключение, обычных запросов больше нет', async () => {
  const { cloud, calls } = await setup();
  assert.equal(cloud.status().live, false, 'до обмена по расписанию — обычные запросы');
  cloud.start(100_000);
  await until('подключение', () => cloud.status().live);
  await cloud.sync();
  calls.length = 0;
  await cloud.sync(true);
  assert.deepEqual(calls, ['ws POST /heartbeat']);
  assert.equal(cloud.status().lastError, null);
});

test('гость оплатил — сайт сказал сам, деньги на балансе без опроса', async () => {
  const { cloud, hall, site, calls, pushAll } = await setup();
  cloud.start(100_000);
  await until('подключение', () => cloud.status().live);
  await cloud.sync();
  const g = hall.guests.add({ name: 'Азиз' });
  const t = await cloud.createOnlineTopup(g.id, 20_000, 'Дильшод');
  await cloud.checkOnlineTopup(t.id);
  calls.length = 0;
  for (let i = 0; i < 5; i++) await cloud.checkOnlineTopup(t.id);
  await cloud.sync();
  assert.deepEqual(calls.filter((c) => c.includes('GET /online-topups')).length <= 1, true, `экран с QR сайт не опрашивает: ${calls.join(', ')}`);
  site.topup.status = 'paid';
  pushAll();
  await until('зачисление', () => hall.guests.get(g.id).balance === 20_000);
  await until('подтверждение сайту', () => site.topup.applied);
});

test('лимиты долга поменяли — касса перечитывает их сразу', async () => {
  const { cloud, calls, pushAll } = await setup();
  cloud.start(100_000);
  await until('подключение', () => cloud.status().live);
  await cloud.sync();
  calls.length = 0;
  pushAll({ credit: true });
  await until('лимиты', () => calls.includes('ws GET /credit'));
});

test('старый сайт без подключения — касса работает обычными запросами и не стучится каждый раз', async () => {
  const { cloud, calls, site } = await setup({ sockets: false });
  cloud.start(30);
  await until('несколько обменов', () => site.upgrades >= 1);
  await new Promise((r) => setTimeout(r, 400));
  await cloud.sync(true);
  assert.equal(site.upgrades, 1, 'следующая попытка — через несколько секунд, дальше реже');
  assert.ok(calls.every((c) => c.startsWith('http ')));
  assert.equal(cloud.status().lastError, null);
});

test('обрыв посреди вызова — «нет связи», очередь цела и уходит обычным запросом', async () => {
  const { cloud, hall, site, calls } = await setup();
  cloud.start(100_000);
  await until('подключение', () => cloud.status().live);
  await cloud.sync();
  const g = hall.guests.add({ name: 'Тимур' });
  hall.topUpGuest(g.id, { payment: { cash: 15_000 }, operator: 'Дильшод' });
  site.silent = true;
  await cloud.sync();
  assert.match(cloud.status().lastError ?? '', /Нет связи/);
  assert.equal(cloud.status().live, false, 'молчащему подключению больше не верим');
  assert.equal(cloud.status().pending, 1);
  calls.length = 0;
  await cloud.sync();
  assert.ok(calls.includes('http POST /topups'), calls.join(', '));
  assert.equal(cloud.status().pending, 0);
});

test('кассу отключили на сайте — узнаёт сразу и забывает ключ', async () => {
  const { cloud, site, sockets } = await setup();
  cloud.start(100_000);
  await until('подключение', () => cloud.status().live);
  await cloud.sync();
  site.revoked = true;
  for (const ws of sockets) ws.close(4401);
  await until('ключ забыт', () => cloud.status().revoked);
  assert.deepEqual([cloud.linked, cloud.status().live], [false, false]);
});
