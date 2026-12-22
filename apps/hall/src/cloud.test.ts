import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Staff } from './staff.js';
import { Cloud } from './cloud.js';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { callName, lostFields, mergeShape, shapeOf, unknownFields, type Contract } from '../../../packages/contract/src/index.js';

/**
 * Связь кассы с сайтом. Сайт здесь — подставной сервер с теми же адресами и ответами, что у настоящего
 * (backend/src/industries/pchall): он умеет пропадать, терять ответы, отклонять сессии и отзывать ключ.
 */

/**
 * Договор формата с сайтом (contracts/club-app.json, учебник, глава 30): форму ответов записал тест сайта с настоящих
 * ответов. Подставной сайт ниже сверяется с ним — касса не должна ждать поля, которого сайт не присылает, и звать
 * адрес, которого у сайта нет. Запросы кассы записываются сюда же (CONTRACT_RECORD=1): сайт проверяет, что принимает их.
 */
const CONTRACT_FILE = fileURLToPath(new URL('../../../contracts/club-app.json', import.meta.url));
const RECORD = process.env.CONTRACT_RECORD === '1';
const contract: Contract = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'));
const contractProblems: string[] = [];
const sentRequests: Record<string, { shape: ReturnType<typeof shapeOf>; example: unknown }> = {};

const MIN = 60_000;
const TZ = 300;

interface Site {
  url: string;
  codes: Map<string, string>;
  /** Ключи, которые сайт признаёт */
  keys: Set<string>;
  pcs: Array<{ extId: string; name: string; zone: string }>;
  pcsPuts: number;
  /** Сколько раз касса спросила список оплаченных онлайн-пополнений */
  topupGets: number;
  statuses: Map<string, string>;
  /** Балансы гостей «на сейчас», как их сообщила касса */
  balances: Map<string, number>;
  sessions: Map<string, any>;
  topups: Map<string, any>;
  shifts: Map<string, any>;
  /** Прайс на сайте и цены, которые сообщила касса */
  prices: { version: number; tariffs: any[]; packages: any[] } | null;
  reported: { tariffs: any[]; packages: any[] } | null;
  priceGets: number;
  /** Каталог бара на сайте и принятые продажи кассы */
  products: Array<{ id: number; name: string; price: number; category: string; trackStock: boolean; stock: number }>;
  barSales: Map<string, any>;
  /** Сотрудники сайта: логин → пароль и описание */
  staff: Map<string, { password: string; userId: number; name: string; role: 'admin' | 'operator'; version: string }>;
  /** Ответ сайта на запрос лицензии: null — ключ подписи не задан; иначе строка и подпись */
  license: { payload: string; signature: string } | null;
  licenseMachines: string[];
  /** Лимиты долга по уровням доверия, которые сайт отдаёт кассе */
  credit: Array<{ extId: string; level: string; limit: number }>;
  creditGets: number;
  /** Гости, которых помнит сайт (для восстановления после переустановки) */
  guests: Array<{ extId: string; name: string; phone?: string; balance: number }>;
  /** Онлайн-оплата клуба на сайте и выданные ссылки на пополнение */
  onlineOn: boolean;
  online: Map<number, { id: number; guestExtId: string; amount: number; status: string; applied: boolean; expiresAt: string }>;
  posts: number;
  /** Сайт не отвечает */
  down: boolean;
  /** Сайт принял пачку, но ответ до кассы не дошёл */
  loseAnswer: boolean;
  /** Сессии, которые сайт отклоняет: номер → причина */
  reject: Map<string, string>;
  /** Отклонять всё с суммой больше этой — как «сессию из будущего» при сбитых часах */
  now: () => number;
  close: () => Promise<void>;
}

const licenseKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' });

async function fakeSite(now: () => number): Promise<Site> {
  const site: Site = {
    url: '', codes: new Map(), keys: new Set(), pcs: [], pcsPuts: 0, topupGets: 0, statuses: new Map(), balances: new Map(), sessions: new Map(), topups: new Map(), shifts: new Map(), prices: null, reported: null, priceGets: 0, products: [], barSales: new Map(), staff: new Map(), guests: [], credit: [], creditGets: 0, license: null, licenseMachines: [], onlineOn: true, online: new Map(),
    posts: 0, down: false, loseAnswer: false, reject: new Map(), now, close: async () => {},
  };
  const read = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf-8')) : {};
  };
  const server = createServer((req, res) => {
    void (async () => {
      const body = await read(req);
      if (site.down) return req.socket.destroy();
      const path = (req.url ?? '').replace('/api/club-app', '').split('?')[0];
      const call = callName(req.method ?? 'GET', path);
      if (req.method !== 'GET') {
        if (RECORD) sentRequests[call] = sentRequests[call] ? { ...sentRequests[call], shape: mergeShape(sentRequests[call].shape, shapeOf(body)) } : { shape: shapeOf(body), example: body };
        else if (contract[call]?.request) contractProblems.push(...lostFields(contract[call].request!, body, `${call}: запрос`));
      }
      if (!RECORD && !contract[call]) contractProblems.push(`${call}: касса зовёт адрес, которого нет в договоре с сайтом`);
      const send = (status: number, data: unknown) => {
        // Подставной ответ — только такой, какой присылает настоящий сайт
        if (!RECORD && status < 300 && contract[call]?.response) contractProblems.push(...unknownFields(contract[call].response!, JSON.parse(JSON.stringify(data)), `${call}: ответ`));
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      if (req.method === 'POST' && path === '/pair') {
        const key = site.codes.get(body.code);
        if (!key) return send(400, { error: 'Код не подошёл или устарел — возьмите в CRM новый', code: 'BAD_CODE' });
        site.codes.delete(body.code);
        site.keys.add(key);
        return send(200, { key, app: { id: 1, name: 'ПК-зал', businessName: 'Arena' } });
      }
      if (!site.keys.has(String(req.headers['x-app-key'] ?? ''))) return send(401, { error: 'Приложение отключено от CRM — подключите его заново кодом', code: 'APP_REVOKED' });
      if (req.method === 'PUT' && path === '/pcs') {
        site.pcs = body.pcs;
        site.pcsPuts++;
        return send(200, { pcs: site.pcs.length });
      }
      if (req.method === 'POST' && path === '/heartbeat') {
        for (const p of body.pcs) site.statuses.set(p.extId, p.status);
        for (const g of body.guests ?? []) site.balances.set(g.extId, g.balance);
        if (body.prices) site.reported = body.prices;
        return send(200, { ok: true, serverTime: new Date(site.now()).toISOString(), online: { on: site.onlineOn, provider: 'test', title: 'Тестовая оплата', test: true }, pricesVersion: site.prices?.version ?? 0, staffHash: [...site.staff.values()].map((u) => `${u.userId}:${u.version}`).join('|') || 'none', productsHash: site.products.length ? JSON.stringify(site.products).length.toString(16) + site.products.map((p) => p.stock).join('.') : undefined, onlineTopupsPaid: [...site.online.values()].filter((t) => t.status === 'paid' && !t.applied).length });
      }
      if (req.method === 'POST' && path === '/sessions') {
        site.posts++;
        const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
        for (const s of body.sessions) {
          const why = site.reject.get(s.extId) ?? (s.cash + s.card + s.other + (s.balance ?? 0) !== s.amount ? 'Наличные + карта + прочее + баланс не равны сумме' : null);
          if (why) out.rejected.push({ extId: s.extId, error: why });
          else if (site.sessions.has(s.extId)) out.duplicates.push(s.extId);
          else {
            site.sessions.set(s.extId, s);
            out.accepted.push(s.extId);
          }
        }
        if (site.loseAnswer) return req.socket.destroy();
        return send(200, out);
      }
      if (req.method === 'POST' && path === '/topups') {
        const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
        for (const t of body.topups) {
          const why = site.reject.get(t.extId) ?? (t.cash + t.card + t.other !== t.amount ? 'Наличные + карта + прочее не равны сумме' : null);
          if (why) out.rejected.push({ extId: t.extId, error: why });
          else if (site.topups.has(t.extId)) out.duplicates.push(t.extId);
          else {
            site.topups.set(t.extId, t);
            out.accepted.push(t.extId);
          }
        }
        return send(200, out);
      }
      if (req.method === 'POST' && path === '/shifts') {
        const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
        for (const sh of body.shifts) {
          if (site.shifts.has(sh.extId)) out.duplicates.push(sh.extId);
          else {
            site.shifts.set(sh.extId, sh);
            out.accepted.push(sh.extId);
          }
        }
        return send(200, out);
      }
      if (req.method === 'GET' && path === '/guests') return send(200, { guests: site.guests });
      if (req.method === 'GET' && path === '/license') {
        site.licenseMachines.push(new URL(req.url ?? '', 'http://x').searchParams.get('machine') ?? '');
        return send(200, site.license ? { configured: true, ...site.license } : { configured: false });
      }
      if (req.method === 'GET' && path === '/credit') {
        site.creditGets++;
        return send(200, { guests: site.credit });
      }
      const staffView = (login: string, u: { userId: number; name: string; role: string; version: string }) => ({ userId: u.userId, login, name: u.name, role: u.role, version: u.version });
      if (req.method === 'GET' && path === '/staff') return send(200, { staff: [...site.staff.entries()].map(([l, u]) => staffView(l, u)) });
      if (req.method === 'POST' && path === '/staff/login') {
        const u = site.staff.get(String(body.login).trim().toLowerCase());
        if (!u || u.password !== body.password) return send(401, { error: 'Неверный логин или пароль', code: 'BAD_CREDENTIALS' });
        return send(200, staffView(String(body.login).trim().toLowerCase(), u));
      }
      if (req.method === 'GET' && path === '/products') return send(200, { products: site.products });
      if (req.method === 'POST' && path === '/bar-sales') {
        const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
        for (const b of body.sales) {
          if (site.barSales.has(b.extId)) out.duplicates.push(b.extId);
          else {
            site.barSales.set(b.extId, b);
            for (const it of b.items) {
              const p = site.products.find((x) => x.id === it.productId);
              if (p) p.stock -= it.qty;
            }
            out.accepted.push(b.extId);
          }
        }
        return send(200, out);
      }
      if (req.method === 'GET' && path === '/prices') {
        site.priceGets++;
        return site.prices ? send(200, site.prices) : send(404, { error: 'Цены на сайте не заданы', code: 'NO_PRICES' });
      }
      const view = (t: { id: number; guestExtId: string; amount: number; status: string; applied: boolean; expiresAt: string }) => ({ ...t, payUrl: `${site.url}/pay/test/tok-${t.id}`, test: true });
      if (req.method === 'POST' && path === '/online-topups') {
        if (!site.onlineOn) return send(400, { error: 'Онлайн-оплата не подключена', code: 'ONLINE_OFF' });
        const t = { id: 700 + site.online.size, guestExtId: body.guestExtId, amount: body.amount, status: 'pending', applied: false, expiresAt: new Date(site.now() + 15 * 60_000).toISOString() };
        site.online.set(t.id, t);
        return send(201, view(t));
      }
      if (req.method === 'GET' && path === '/online-topups') site.topupGets++;
      if (req.method === 'GET' && path === '/online-topups') return send(200, { topups: [...site.online.values()].filter((t) => t.status === 'paid' && !t.applied).map(view) });
      const m = /^\/online-topups\/(\d+)(\/applied)?$/.exec(path);
      if (m) {
        const t = site.online.get(Number(m[1]));
        if (!t) return send(404, { error: 'Пополнение не найдено', code: 'NOT_FOUND' });
        if (req.method === 'GET') return send(200, view(t));
        if (t.status !== 'paid') return send(409, { error: 'Не оплачено', code: 'NOT_PAID' });
        t.applied = true;
        return send(200, { ok: true });
      }
      send(404, { error: 'Нет такого адреса' });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  site.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return site;
}

describe('связь с сайтом', () => {
  const clock = { t: Date.UTC(2026, 10, 16, 14, 0) - TZ * MIN };
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: TZ, licenseKey: licenseKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString() });
  // Компьютеры всегда на связи и подтверждают — здесь проверяется не зал, а обмен с сайтом
  hall.attach({ isOnline: () => true, push: async () => true, drop: () => {} });
  let site: Site;
  let cloud: Cloud;
  const ids: number[] = [];

  /** Гость сыграл minutes минут из купленного часа и ушёл */
  const play = async (pc: number, minutes: number, guestName = '') => {
    const purchase = { mode: 'time' as const, minutes: 60 };
    const s = await hall.startSession({ pcId: ids[pc], guestName, purchase, payment: { cash: hall.quote('Общий', purchase).amount }, operator: 'Дильшод' });
    clock.t += minutes * MIN;
    return hall.stopSession(s.id, { operator: 'Дильшод' });
  };

  before(async () => {
    site = await fakeSite(() => clock.t);
    cloud = new Cloud(db, hall, { url: site.url, version: '0.1.0', machine: 'KASSA', heartbeatMs: 0, creditEveryMs: 0, licenseEveryMs: 0, timeoutMs: 2000 });
    hall.setTariff({ hourlyRate: 12_000 });
    for (const name of ['ПК 1', 'ПК 2', 'ПК 3']) ids.push(hall.addPc({ name, zone: 'Общий' }).id);
    hall.openShift({ cashStart: 0, operator: 'Дильшод' });
  });
  after(async () => {
    await cloud.stop();
    await site.close();
    db.close();
    if (RECORD) {
      const fresh: Contract = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'));
      for (const [call, r] of Object.entries(sentRequests)) fresh[call] = { ...fresh[call], request: r.shape, requestExample: r.example };
      writeFileSync(CONTRACT_FILE, JSON.stringify(Object.fromEntries(Object.entries(fresh).sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n');
    }
  });

  test('адрес сайта — только https (http — лишь на этом же компьютере)', () => {
    assert.throws(() => new Cloud(db, hall, { url: 'http://tillo.example' }), /https/);
    assert.equal(new Cloud(db, hall, { url: 'https://tillo.example/что-угодно' }).url, 'https://tillo.example');
    assert.equal(new Cloud(db, hall).url, 'https://tillo.onrender.com');
  });

  test('без подключения касса работает сама и копит очередь', async () => {
    await play(0, 60, 'Азиз');
    const st = await cloud.sync();
    assert.deepEqual([st.linked, st.pending, st.rejected, st.lastOkAt], [false, 1, 0, null]);
    assert.equal(site.sessions.size, 0);
  });

  test('подключение кодом: неверный код, верный код, первый обмен', async () => {
    await assert.rejects(cloud.pair('000000'), (e: HallError) => e.code === 'BAD_CODE' && /Код не подошёл/.test(e.message));
    assert.equal(cloud.linked, false);

    site.codes.set('123456', 'key-'.padEnd(43, 'a'));
    const st = await cloud.pair('123456');
    assert.deepEqual([st.linked, st.revoked, st.app, st.business, st.pending, st.lastError], [true, false, 'ПК-зал', 'Arena', 0, null]);
    assert.equal(st.clockSkewMs, 0);
    // Ключ наружу не отдаётся
    assert.ok(!JSON.stringify(st).includes('key-'));
    // Код одноразовый
    await assert.rejects(cloud.pair('123456'), (e: HallError) => e.code === 'BAD_CODE');
    assert.equal(cloud.linked, true, 'неудачная попытка с новым кодом действующее подключение не ломает');

    // Сайт получил компьютеры, их статусы и сессию, сыгранную ещё до подключения
    assert.deepEqual(site.pcs.map((p) => [p.name, p.zone]), [['ПК 1', 'Общий'], ['ПК 2', 'Общий'], ['ПК 3', 'Общий']]);
    assert.deepEqual([...site.statuses.values()], ['free', 'free', 'free']);
    const [s] = [...site.sessions.values()];
    assert.deepEqual([s.pcName, s.minutes, s.amount, s.cash, s.card, s.customerName, s.operator, s.tariff], ['ПК 1', 60, 12_000, 12_000, 0, 'Азиз', 'Дильшод', 'Общий']);
    assert.equal(s.pcExtId, site.pcs[0].extId);
    assert.equal(new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime(), 60 * MIN);
  });

  test('статусы компьютеров и список — сайт видит то же, что касса', async () => {
    const purchase = { mode: 'time' as const, minutes: 60 };
    const s = await hall.startSession({ pcId: ids[1], purchase, payment: { card: 12_000 }, operator: 'Дильшод' });
    await hall.pauseSession(s.id, 'Дильшод');
    hall.setService(ids[2], true, 'Шахзод');
    await cloud.sync();
    // Пауза для сайта — «занят»
    assert.deepEqual([...site.statuses.values()], ['free', 'busy', 'service']);
    const puts = site.pcsPuts;
    await cloud.sync();
    assert.equal(site.pcsPuts, puts, 'список не менялся — второй раз не отправляется');

    hall.setService(ids[2], false, 'Шахзод');
    hall.renamePc(ids[2], { name: 'ПК 30', zone: 'VIP' });
    const extra = hall.addPc({ name: 'ПК 4', zone: 'Общий' }).id;
    await cloud.sync();
    assert.deepEqual(site.pcs.map((p) => p.name), ['ПК 1', 'ПК 2', 'ПК 30', 'ПК 4']);
    hall.removePc(extra, 'Шахзод');
    await cloud.sync();
    assert.deepEqual(site.pcs.map((p) => `${p.name}/${p.zone}`), ['ПК 1/Общий', 'ПК 2/Общий', 'ПК 30/VIP']);

    // Сессия с возвратом: сайту уходит то, что осталось в кассе
    await hall.resumeSession(s.id, 'Дильшод');
    clock.t += 20 * MIN;
    await hall.stopSession(s.id, { refundTo: 'card', operator: 'Дильшод' });
    const st = await cloud.sync();
    assert.equal(st.pending, 0);
    const sent = [...site.sessions.values()].at(-1);
    assert.deepEqual([sent.pcName, sent.minutes, sent.amount, sent.cash, sent.card], ['ПК 2', 20, 4_000, 0, 4_000]);
  });

  test('статусы уходят сразу при изменении, без изменений — раз в минуту', async () => {
    const slow = new Cloud(db, hall, { url: site.url, heartbeatMs: 60_000, timeoutMs: 2000 });
    let beats = 0;
    const real = site.now;
    site.now = () => (beats++, clock.t);
    await slow.sync();
    await slow.sync();
    assert.equal(beats, 1, 'ничего не менялось — второй раз статусы не отправлены');
    hall.setService(ids[2], true, 'Шахзод');
    await slow.sync();
    assert.deepEqual([beats, site.statuses.get(site.pcs[2].extId)], [2, 'service']);
    hall.setService(ids[2], false, 'Шахзод');
    // «Отправить сейчас» спрашивает сайт, даже когда отправлять нечего
    await slow.sync();
    await slow.sync(true);
    assert.equal(beats, 4);
    site.now = real;
  });

  test('без интернета сессии ждут в очереди и доходят по одному разу', async () => {
    const before = site.sessions.size;
    site.down = true;
    await play(0, 30);
    await play(0, 45);
    let st = await cloud.sync();
    assert.deepEqual([st.pending, st.lastError], [2, 'Нет связи с сайтом']);
    assert.equal(st.linked, true, 'обрыв связи подключение не сбрасывает');

    // Сайт принял пачку, но ответ потерялся: касса считает сессии неотправленными и шлёт снова
    site.down = false;
    site.loseAnswer = true;
    st = await cloud.sync();
    assert.deepEqual([st.pending, site.sessions.size - before], [2, 2]);
    site.loseAnswer = false;
    st = await cloud.sync();
    assert.deepEqual([st.pending, st.lastError, site.sessions.size - before], [0, null, 2], 'повтор ничего не удвоил');
    assert.ok(st.lastOkAt);

    // Отправленное второй раз не уходит
    const posts = site.posts;
    await cloud.sync();
    assert.equal(site.posts, posts);
  });

  test('сданная смена уходит на сайт один раз: кто сдал, сколько должно быть и пересчитано', async () => {
    const before = site.shifts.size;
    await play(1, 20);
    // Часть наличных забрали посреди смены: на сайте должно сойтись «начало + приход − забрали = должно быть»
    const shift = hall.collectCash({ amount: 2_000, operator: 'Дильшод' });
    const closed = hall.closeShift({ cashCounted: shift.cashExpected - 5_000, note: 'не хватает 5 000', operator: 'Дильшод' });
    await cloud.sync();
    assert.equal(site.shifts.size - before, 1);
    const sent = [...site.shifts.values()].at(-1);
    assert.equal(sent.cashExpected, closed.cashExpected);
    assert.equal(sent.collected, 2_000);
    assert.equal(sent.cashStart + sent.cashNet - sent.collected, sent.cashExpected);
    assert.equal(sent.cashCounted, closed.cashExpected - 5_000);
    assert.equal(sent.discrepancy, -5_000);
    assert.equal(sent.closedBy, 'Дильшод');
    assert.equal(sent.note, 'не хватает 5 000');
    assert.ok(sent.sessions >= 1);
    // Повторный обмен смену не дублирует; открытая смена не уходит
    hall.openShift({ cashStart: 0, operator: 'Дильшод' });
    await cloud.sync();
    assert.equal(site.shifts.size - before, 1);
  });

  test('цены с сайта: касса сообщает свои, забирает прайс по версии, пакеты узнаёт по номеру, сама не правит', async () => {
    // Свои цены касса сообщает сайту — владелец может взять их за основу
    const local = hall.savePackage({ name: 'Свой пакет', zone: '', minutes: 120, untilMinute: null, price: 20_000, saleFrom: null, saleTo: null });
    await cloud.sync();
    assert.equal(site.reported?.tariffs[0].hourlyRate, 12_000);
    assert.ok(site.reported?.packages.some((p) => p.name === 'Свой пакет'));
    assert.equal(hall.pricesFromSite, false);

    // Владелец сохранил прайс — касса применяет его целиком
    const night = { key: 'night-key-0001', name: 'Ночь', zone: '', minutes: null, untilMinute: 480, price: 30_000, saleFrom: 1320, saleTo: 120 };
    site.prices = {
      version: 1,
      tariffs: [{ zone: '', hourlyRate: 12_000, bands: [] }, { zone: 'VIP', hourlyRate: 20_000, bands: [{ from: 1320, to: 480, hourlyRate: 15_000 }] }],
      packages: [night],
    };
    await cloud.sync();
    assert.deepEqual(hall.listTariffs().map((t) => [t.zone, t.hourlyRate, t.bands.length]), [['', 12_000, 0], ['VIP', 20_000, 1]]);
    const pkgs = hall.listPackages();
    assert.deepEqual(pkgs.map((p) => [p.name, p.untilMinute, p.price]), [['Ночь', 480, 30_000]], 'свой пакет кассы ушёл из продажи');
    assert.ok(!pkgs.some((p) => p.id === local));
    assert.equal(hall.pricesFromSite, true);
    assert.throws(() => hall.assertLocalPrices(), (e: HallError) => e.code === 'PRICES_FROM_SITE');
    // Та же версия второй раз не скачивается; новые цены кассы уходят на сайт
    const gets = site.priceGets;
    await cloud.sync();
    assert.equal(site.priceGets, gets);
    assert.deepEqual(site.reported?.packages.map((p) => p.name), ['Ночь']);

    // Изменённый пакет — тот же пакет в кассе (по номеру), новая цена
    site.prices = { ...site.prices, version: 2, packages: [{ ...night, price: 35_000 }] };
    await cloud.sync();
    assert.deepEqual(hall.listPackages().map((p) => [p.id, p.price]), [[pkgs[0].id, 35_000]]);

    // Испорченный прайс не применяется: действующие цены остаются, причина видна
    site.prices = { ...site.prices, version: 3, tariffs: [{ zone: '', hourlyRate: 12_000, bands: [{ from: 60, to: 60, hourlyRate: 1 }] }] };
    const st = await cloud.sync();
    assert.match(st.lastError ?? '', /Цены с сайта не применились/);
    assert.equal(hall.listTariffs().length, 2);
    assert.equal(hall.listPackages()[0].price, 35_000);

    // Владелец исправил — дальше всё как было (общая цена прежняя: на ней считают следующие проверки)
    site.prices = { version: 4, tariffs: [{ zone: '', hourlyRate: 12_000, bands: [] }], packages: [] };
    const ok = await cloud.sync();
    assert.equal(ok.lastError, null);
    assert.deepEqual(hall.listPackages(), []);
  });

  test('бар: каталог приходит с сайта, продажа уходит на сайт один раз, остаток — как на сайте', async () => {
    site.products = [{ id: 11, name: 'Кола 0,5', price: 8000, category: 'Напитки', trackStock: true, stock: 5 }];
    await cloud.sync();
    assert.deepEqual(hall.bar.products().map((p) => [p.name, p.stock]), [['Кола 0,5', 5]]);
    const sale = hall.bar.sell({ items: [{ productId: 11, qty: 2 }], payment: { cash: 16000 }, operator: 'Дильшод' });
    assert.equal(cloud.status().pending, 1);
    await cloud.sync();
    assert.deepEqual([...site.barSales.keys()], [sale.extId]);
    assert.equal(site.barSales.get(sale.extId).total, 16000);
    // Сайт списал колу — касса забрала свежий остаток, а не вычла проданное второй раз
    assert.deepEqual(hall.bar.products().map((p) => p.stock), [3]);
    await cloud.sync();
    assert.equal(site.barSales.size, 1);
    assert.equal(cloud.status().pending, 0);
  });

  test('вход логином Tillo: через сайт, потом и без интернета; сменил пароль или отключён — не пускает', async () => {
    const staff = new Staff(db, () => clock.t);
    cloud.attachStaff(staff);
    site.staff.set('malika', { password: 'tillo-pass-1', userId: 501, name: 'Малика', role: 'operator', version: 'v1' });
    await assert.rejects(cloud.staffLogin('malika', 'wrong'), (e: Error & { code?: string }) => e.code === 'BAD_CREDENTIALS');
    await cloud.staffLogin(' Malika ', 'tillo-pass-1');
    const first = staff.login('malika', 'tillo-pass-1');
    assert.deepEqual([first.staff.name, first.staff.role, first.staff.cloud], ['Малика', 'operator', true]);
    // Сотрудника с сайта в кассе не правят
    assert.throws(() => staff.update(first.staff.id, { role: 'admin' }), (e: HallError) => e.code === 'CLOUD_STAFF');
    // Без интернета — по сохранённому входу
    site.down = true;
    await assert.rejects(cloud.staffLogin('malika', 'tillo-pass-1'), (e: Error & { code?: string }) => e.code === 'NETWORK');
    assert.ok(staff.canLoginOffline('malika'));
    assert.ok(staff.login('malika', 'tillo-pass-1').token);
    site.down = false;
    // На сайте сменили пароль: касса узнаёт при обмене, забывает вход и выводит сотрудника
    site.staff.set('malika', { ...site.staff.get('malika')!, password: 'new-pass-22', version: 'v2' });
    await cloud.sync();
    assert.equal(staff.byToken(first.token), null);
    assert.equal(staff.canLoginOffline('malika'), false);
    assert.throws(() => staff.login('malika', 'tillo-pass-1'), (e: HallError) => e.code === 'BAD_CREDENTIALS');
    await cloud.staffLogin('malika', 'new-pass-22');
    const again = staff.login('malika', 'new-pass-22');
    // Отключили на сайте — не входит
    site.staff.delete('malika');
    await cloud.sync();
    assert.equal(staff.byToken(again.token), null);
    assert.throws(() => staff.login('malika', 'new-pass-22'), (e: HallError) => e.code === 'BAD_CREDENTIALS');
    // Логин своего сотрудника кассы важнее: с сайта такой не заводится
    staff.create({ login: 'kassa1', name: 'Касса', password: 'local-pass', role: 'operator' });
    site.staff.set('kassa1', { password: 'tillo-pass-9', userId: 502, name: 'Другой', role: 'admin', version: 'v1' });
    await assert.rejects(cloud.staffLogin('kassa1', 'tillo-pass-9'), (e: HallError) => e.code === 'DUPLICATE');
    site.staff.delete('kassa1');
  });

  test('сайт отклонил сессию: причина видна, остальные проходят, после исправления — повтор', async () => {
    const bad = await play(0, 10);
    const good = await play(0, 15);
    site.reject.set(bad.extId, 'Сессия из будущего — проверьте часы компьютера');
    let st = await cloud.sync();
    assert.deepEqual([st.pending, st.rejected], [0, 1]);
    assert.ok(site.sessions.has(good.extId));
    assert.deepEqual(hall.rejectedUploads().map((r) => [r.id, r.pcName, r.error]), [[bad.id, 'ПК 1', 'Сессия из будущего — проверьте часы компьютера']]);

    // Отклонённая сама заново не отправляется
    const posts = site.posts;
    await cloud.sync();
    assert.equal(site.posts, posts);

    site.reject.clear();
    assert.equal(hall.retryRejected(), 1);
    st = await cloud.sync();
    assert.deepEqual([st.pending, st.rejected, site.sessions.has(bad.extId)], [0, 0, true]);
  });

  test('часы кассы спешат — касса это видит', async () => {
    const real = site.now;
    site.now = () => clock.t - 7 * MIN;
    const st = await cloud.sync();
    assert.equal(st.clockSkewMs, 7 * MIN);
    site.now = real;
  });

  test('баланс гостей: пополнения, выдачи и сессии с баланса уходят на сайт', async () => {
    const g = hall.guests.add({ name: 'Азиз', phone: '+998901230001', login: 'aziz', pin: '1234' });
    hall.topUpGuest(g.id, { payment: { cash: 20_000, card: 10_000 }, operator: 'Дильшод' });
    const s = await hall.startSession({ pcId: ids[0], guestId: g.id, purchase: { mode: 'time', minutes: 60 }, payment: { balance: 12_000 }, operator: 'Дильшод' });
    clock.t += 30 * MIN;
    const done = await hall.stopSession(s.id, { refundTo: 'balance', operator: 'Дильшод' });
    hall.payOutGuest(g.id, { amount: 4_000, method: 'cash', operator: 'Дильшод', note: 'уезжает' });
    let st = await cloud.sync();
    assert.deepEqual([st.pending, st.rejected, st.lastError], [0, 0, null]);

    assert.deepEqual(
      [...site.topups.values()].map((t) => [t.kind, t.guestExtId === g.extId, t.guestName, t.guestPhone, t.amount, t.cash, t.card, t.balanceAfter, t.operator, t.note]),
      [
        ['topup', true, 'Азиз', '+998901230001', 30_000, 20_000, 10_000, 30_000, 'Дильшод', ''],
        ['refund', true, 'Азиз', '+998901230001', 4_000, 4_000, 0, 20_000, 'Дильшод', 'уезжает'],
      ],
    );
    const sent = site.sessions.get(done.extId);
    assert.deepEqual([sent.amount, sent.balance, sent.cash, sent.guestExtId, sent.balanceAfter, sent.customerPhone, sent.customerName], [6_000, 6_000, 0, g.extId, 24_000, '+998901230001', 'Азиз']);
    // Движения по балансу внутри кассы (списание и возврат несыгранного) сайту не шлются — он видит их по сессии
    assert.equal(site.topups.size, 2);
    assert.equal(site.balances.get(g.extId), 20_000);

    // Гость сел играть на деньги с баланса: событий для сайта нет, но баланс «на сейчас» уходит сразу
    const live = await hall.startSession({ pcId: ids[0], guestId: g.id, purchase: { mode: 'time', minutes: 60 }, payment: { balance: 12_000 }, operator: 'Дильшод' });
    await cloud.sync();
    assert.deepEqual([site.balances.get(g.extId), site.topups.size], [8_000, 2]);
    clock.t += 60 * MIN;
    hall.tick();
    await cloud.sync();
    assert.deepEqual([site.sessions.get(live.extId).balance, site.sessions.get(live.extId).balanceAfter], [12_000, 8_000]);

    // Сайт отклонил пополнение: оно в списке отклонённых, повтор после исправления проходит
    hall.topUpGuest(g.id, { payment: { cash: 5_000 }, operator: 'Дильшод' });
    const bad = hall.guests.uploadQueue()[0];
    site.reject.set(bad.extId, 'Пополнение из будущего — проверьте часы компьютера');
    st = await cloud.sync();
    assert.deepEqual([st.pending, st.rejected], [0, 1]);
    assert.deepEqual(hall.guests.rejectedUploads().map((r) => [r.guestName, r.kind, r.amount, r.error]), [['Азиз', 'topup', 5_000, 'Пополнение из будущего — проверьте часы компьютера']]);
    site.reject.clear();
    assert.equal(hall.guests.retryRejected(), 1);
    st = await cloud.sync();
    assert.deepEqual([st.pending, st.rejected, site.topups.size], [0, 0, 3]);

    // После переустановки кассы: гости с сайта, которых в кассе нет
    site.guests = [
      { extId: g.extId, name: 'Азиз', balance: 1 },
      { extId: 'site-guest-9', name: 'Сардор', phone: '+998901234567', balance: 7_000 },
    ];
    assert.equal(await cloud.restoreGuests(), 1);
    assert.deepEqual([hall.guestList('сардор')[0].balance, hall.guests.get(g.id).balance], [7_000, 13_000]);
    site.down = true;
    await assert.rejects(cloud.restoreGuests(), (e: HallError) => e.code === 'CLOUD_DOWN');
    site.down = false;
  });

  test('лицензия: сайт без ключа подписи — касса без проверки; с ключом — принимается подписанная, чужая подпись и чужое приложение отвергаются', async () => {
    const at = Date.now();
    const make = (o: { app?: number; key?: typeof licenseKeys.privateKey; pcs?: number } = {}) => {
      const payload = JSON.stringify({ v: 1, businessId: 1, app: o.app ?? 1, pcs: o.pcs ?? 40, issuedAt: new Date(at).toISOString(), until: new Date(at + 7 * 86_400_000).toISOString(), state: 'paid' });
      return { payload, signature: sign('sha256', Buffer.from(`tillo-license|${payload}`), { key: o.key ?? licenseKeys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') };
    };
    // Сайт ключа не имеет — лицензии нет, продажа не блокируется
    site.license = null;
    await cloud.sync();
    assert.equal(hall.license.status().state, 'none');
    assert.ok(site.licenseMachines.includes('KASSA'), 'касса называет свой компьютер');
    // Чужая подпись: не принята, причина видна
    site.license = make({ key: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey });
    await cloud.sync();
    assert.equal(hall.license.status().state, 'none');
    assert.match(cloud.licenseError ?? '', /Подпись лицензии/);
    // Настоящая — принята
    site.license = make({ pcs: 40 });
    await cloud.sync();
    assert.deepEqual([hall.license.status().state, hall.license.status().pcs], ['ok', 40]);
    assert.equal(cloud.licenseError, null);
    // Лицензия другого приложения (сайт ошибся или её подсунули) — старая остаётся
    site.license = make({ app: 999, pcs: 500 });
    await cloud.sync();
    assert.equal(hall.license.status().pcs, 40);
  });

  test('постоплата по уровню доверия: сайт отдаёт лимиты, касса применяет; ручной лимит важнее; потеря уровня сбрасывает', async () => {
    const g = hall.guests.add({ name: 'Проверенный Гость', phone: '+998901230077', login: 'proven', pin: '1234' });
    assert.equal(hall.guests.get(g.id).creditLimit, 0);
    site.credit = [{ extId: g.extId, level: 'Проверенный', limit: 50_000 }, { extId: 'нет-такого', level: 'VIP', limit: 150_000 }];
    await cloud.sync();
    assert.ok(site.creditGets >= 1);
    let v = hall.guests.get(g.id);
    assert.deepEqual([v.creditLimit, v.creditSource, v.creditLevel, hall.guests.availableCredit(g.id)], [50_000, 'site', 'Проверенный', 50_000]);
    // Администратор назначил свой лимит — он важнее
    hall.guests.setCreditLimit(g.id, 20_000);
    v = hall.guests.get(g.id);
    assert.deepEqual([v.creditLimit, v.creditSource, v.creditLevel], [20_000, 'manual', '']);
    hall.guests.setCreditLimit(g.id, 0);
    // Клиент потерял уровень (сайт больше его не отдаёт) — лимит сбрасывается; идущий долг остаётся и гасится как обычно
    hall.lendToGuest(g.id, { amount: 10_000, operator: 'К' });
    site.credit = [];
    await cloud.sync();
    v = hall.guests.get(g.id);
    assert.deepEqual([v.creditLimit, v.creditSource, v.debt, hall.guests.availableCredit(g.id)], [0, null, 10_000, 0]);
    // Сайт без этого адреса (старый) или недоступен — прежние лимиты не пропадают и обмен не ломается
    site.credit = [{ extId: g.extId, level: 'VIP', limit: 150_000 }];
    await cloud.sync();
    assert.equal(hall.guests.get(g.id).creditLimit, 150_000);
    const before = site.creditGets;
    site.down = true;
    await cloud.sync().catch(() => {});
    site.down = false;
    assert.equal(hall.guests.get(g.id).creditLimit, 150_000);
    assert.ok(site.creditGets >= before);
  });

  test('онлайн-пополнение: QR для гостя, оплата — на баланс с бонусом, один раз', async () => {
    const st = await cloud.sync(true);
    assert.deepEqual(st.online, { on: true, title: 'Тестовая оплата', test: true });
    const g = hall.guests.add({ name: 'Тимур', phone: '+998901112233' });
    hall.setBonusTiers([{ from: 50_000, percent: 10 }]);

    const t = await cloud.createOnlineTopup(g.id, 50_000, 'Дильшод');
    assert.deepEqual([t.status, t.amount, t.applied, t.guestName, t.test], ['pending', 50_000, false, 'Тимур', true]);
    assert.match(t.payUrl, /\/pay\/test\/tok-/);
    assert.equal(site.online.get(t.id)!.guestExtId, g.extId);
    // Не оплачено — баланс не меняется
    assert.equal((await cloud.checkOnlineTopup(t.id)).applied, false);
    assert.equal(hall.guests.get(g.id).balance, 0);

    // Гость заплатил: касса, которая ждёт с QR, зачисляет сразу; бонус — по правилам клуба
    site.online.get(t.id)!.status = 'paid';
    const paid = await cloud.checkOnlineTopup(t.id);
    assert.deepEqual([paid.status, paid.applied, paid.balance], ['paid', true, 55_000]);
    assert.equal(hall.guests.get(g.id).bonus, 5_000);
    assert.equal(site.online.get(t.id)!.applied, true, 'сайт знает, что касса зачислила');
    // Повторная проверка и обмен второй раз не зачисляют
    await cloud.checkOnlineTopup(t.id);
    site.online.get(t.id)!.applied = false;
    // Касса оплату уже не ждёт: про «оплачено, не зачислено» узнаёт из отметки «на связи» и забирает следующим обменом
    await cloud.sync();
    await cloud.sync();
    assert.equal(hall.guests.get(g.id).balance, 55_000);
    assert.equal(site.online.get(t.id)!.applied, true);
    // На сайт ушло пополнение «прочим» способом — деньги пришли на счёт клуба у провайдера
    const sent = [...site.topups.values()].find((x) => x.guestExtId === g.extId)!;
    assert.deepEqual([sent.kind, sent.amount, sent.bonus, sent.other, sent.cash, sent.balanceAfter, sent.operator], ['topup', 50_000, 5_000, 50_000, 0, 55_000, 'онлайн']);

    // Касса закрыта, гость оплатил позже — зачислится при следующем обмене
    const t2 = await cloud.createOnlineTopup(g.id, 10_000, 'Дильшод');
    site.online.get(t2.id)!.status = 'paid';
    await cloud.sync();
    assert.deepEqual([hall.guests.get(g.id).balance, hall.onlineTopup(t2.id).applied], [65_000, true]);

    // Срок ссылки вышел — касса перестаёт ждать
    const t3 = await cloud.createOnlineTopup(g.id, 10_000, 'Дильшод');
    clock.t += 16 * MIN;
    site.online.get(t3.id)!.status = 'expired';
    await cloud.sync();
    assert.deepEqual([hall.onlineTopup(t3.id).status, hall.waitingOnlineTopups().includes(t3.id)], ['expired', false]);

    // Онлайн-оплата клуба не подключена, нет связи — понятные ошибки
    site.onlineOn = false;
    await assert.rejects(cloud.createOnlineTopup(g.id, 10_000, 'Дильшод'), (e: HallError) => e.code === 'ONLINE_OFF');
    site.onlineOn = true;
    site.down = true;
    await assert.rejects(cloud.createOnlineTopup(g.id, 10_000, 'Дильшод'), (e: HallError) => e.code === 'CLOUD_DOWN');
    site.down = false;
    hall.setBonusTiers([]);
  });

  test('список оплаченных онлайн-пополнений — только когда он может быть не пуст (а не каждые 15 секунд)', async () => {
    await cloud.sync(true);
    const gets = site.topupGets;
    for (let i = 0; i < 3; i++) await cloud.sync(true);
    assert.equal(site.topupGets, gets, 'ничего не ждём и сайт сказал «оплаченных нет» — не спрашиваем');
    // Оплата, которую касса сама не ждала (например, после переустановки): сайт сообщает в отметке «на связи»
    const g = hall.guests.add({ name: 'Нодир', phone: '+998901114455' });
    site.online.set(990, { id: 990, guestExtId: g.extId, amount: 20_000, status: 'paid', applied: false, expiresAt: new Date(site.now() + 15 * 60_000).toISOString() });
    await cloud.sync(true); // отметка «на связи» приносит «оплаченных: 1»
    await cloud.sync(true); // список забран, деньги на балансе
    assert.equal(site.online.get(990)!.applied, true);
    assert.equal(hall.guests.get(g.id).balance, 20_000);
    // Касса сама ждёт оплату (гость открыл QR) — спрашивает каждый обмен, как раньше
    await cloud.createOnlineTopup(g.id, 10_000, 'Дильшод');
    const before = site.topupGets;
    await cloud.sync(true);
    await cloud.sync(true);
    assert.equal(site.topupGets, before + 2);
  });

  test('сайт отключил приложение: очередь остаётся, новое подключение её отправляет', async () => {
    site.keys.clear();
    const s = await play(1, 60);
    let st = await cloud.sync();
    assert.deepEqual([st.linked, st.revoked, st.pending], [false, true, 1]);
    assert.equal(st.lastError, 'Кассу отключили на сайте — подключите её заново новым кодом');
    // Дальше касса сайт не дёргает
    const posts = site.posts;
    await cloud.sync();
    assert.equal(site.posts, posts);

    site.codes.set('654321', 'key-'.padEnd(43, 'b'));
    const priceGets = site.priceGets;
    st = await cloud.pair('654321');
    assert.deepEqual([st.linked, st.revoked, st.pending, site.sessions.has(s.extId)], [true, false, 0, true]);
    // Новое подключение (может, к другому бизнесу): прайс сайта касса берёт заново, с первого обмена
    assert.equal(site.priceGets, priceGets + 1);
    assert.equal(hall.pricesFromSite, true);

    // Отключение на самой кассе: ключ забыт, сайт больше ничего не получает
    cloud.unlink();
    // Цены снова ведёт сама касса, сотрудники с сайта больше не входят
    assert.equal(hall.pricesFromSite, false);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM staff WHERE cloud_user_id IS NOT NULL AND active = 1')?.n, 0);
    await play(1, 60);
    st = await cloud.sync();
    assert.deepEqual([st.linked, st.revoked, st.app, st.pending], [false, false, '', 1]);
    assert.ok(!JSON.stringify(db.all(`SELECT * FROM settings WHERE key LIKE 'cloud.%'`)).includes('key-'));
  });

  test('договор с сайтом: касса ждёт только те поля, что присылает сайт, и шлёт то, что сайт принимает', () => {
    assert.deepEqual([...new Set(contractProblems)], []);
  });
});
