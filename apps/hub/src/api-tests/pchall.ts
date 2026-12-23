import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { callName, lostFields, mergeShape, shapeOf, type Contract } from '@tillo/contract';
import { base, pool, owner, admin, rpc, report, asApi, ok, setModules, nearMidnight, test, loginToken } from './kit.js';

/**
 * Договор формата с установленной кассой ПК-клуба (contracts/club-app.json, учебник, глава 30): касса обновляется не вместе
 * с сайтом, поэтому поле, которое пропало или сменило тип в ответе сайта, ломает кассы в клубах. Тест ниже записывает
 * форму настоящих ответов (CONTRACT_RECORD=1) и в обычном прогоне сверяет с ней каждый ответ; запросы, которые касса
 * шлёт на самом деле (записаны её тестами, apps/hall/src/cloud.test.ts), сайт должен принимать.
 */
const CONTRACT_FILE = fileURLToPath(new URL('../../../../contracts/club-app.json', import.meta.url));
const RECORD = process.env.CONTRACT_RECORD === '1';
const contract: Contract = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'));

/** Отказ в постоянном подключении: код ответа и код ошибки */
const refused = (path: string, key?: string) =>
  new Promise<[number, string]>((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws').replace(/\/api$/, '') + path, { headers: key ? { 'X-App-Key': key } : {} });
    ws.on('open', () => reject(new Error(`${path}: подключение открылось`)));
    ws.on('error', () => {});
    ws.on('unexpected-response', (_req, res) => {
      let text = '';
      res.on('data', (c) => (text += c)).on('end', () => resolve([res.statusCode!, JSON.parse(text).code]));
    });
  });

/** Постоянное подключение кассы: запросы и метки «что нового» по порядку */
async function openLive(key: string) {
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/club-app/live', { headers: { 'X-App-Key': key } });
  const inbox: any[] = [];
  const answers = new Map<number, (r: { status: number; data: any }) => void>();
  let wake: (() => void) | null = null;
  let id = 0;
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.t === undefined) return answers.get(m.id)!({ status: m.status, data: m.data });
    inbox.push(m);
    wake?.();
  });
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  await new Promise((r, no) => ws.once('open', r).once('error', no));
  return {
    closed,
    call: (method: string, path: string, body?: unknown) =>
      new Promise<{ status: number; data: any }>((r) => {
        answers.set(++id, ({ status, data }) => r({ status, data: data?.serverTime ? { ...data, serverTime: undefined } : data }));
        ws.send(JSON.stringify({ id, method, path, body }));
      }),
    news: async () => {
      for (let i = 0; !inbox.length; i++) {
        if (i > 50) throw new Error('касса не дождалась меток с сайта');
        await Promise.race([new Promise<void>((r) => (wake = r)), new Promise((r) => setTimeout(r, 100))]);
      }
      return inbox.shift();
    },
  };
}

/** ПК-зал */
export default function pchallTests() {

  test(820, 'ПК-зал: приложение подключается кодом из CRM, присылает компьютеры, статусы и сессии без дублей; выручка — в отчёте за период', { skip: nearMidnight }, async () => {
    const appCall = async (method: string, path: string, body?: unknown, key?: string) => {
      const res = await fetch(base + '/club-app' + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(key ? { 'X-App-Key': key } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      // Успешный ответ — по договору с кассой: запись формы или сверка с записанной
      if (res.ok) {
        const name = callName(method, path);
        seen.add(name);
        if (RECORD) recorded[name] = recorded[name] ? mergeShape(recorded[name], shapeOf(data)) : shapeOf(data);
        else if (contract[name]?.response) {
          const lost = lostFields(contract[name].response!, data);
          assert.deepEqual(lost, [], `${name}: ответ сайта изменился так, что старые кассы его не поймут. Если так задумано — новая версия кассы должна выйти раньше, а договор — записан заново (CONTRACT_RECORD=1)`);
        }
      }
      return { status: res.status, data };
    };
    const seen = new Set<string>();
    const recorded: Record<string, ReturnType<typeof shapeOf>> = {};
    // ПК-зал — модуль: пока выключен, адреса сайта для зала не работают
    const mods0 = (await pool.query('SELECT modules FROM business_settings WHERE business_id = 1')).rows[0].modules as string[];
    await setModules(mods0.filter((m) => m !== 'pchall'));
    assert.equal((await asApi(rpc(owner).pchall.overview())).data.code, 'MODULE_OFF');
    await setModules([...mods0, 'pchall']);
    assert.equal((await asApi(rpc().pchall.apps.create({ name: 'Зал' }))).status, 403, 'подключает владелец или администратор');
    const created = await rpc(owner).pchall.apps.create({ name: 'ПК-зал Tillo' });
    assert.match(created.code, /^\d{6}$/);
    const wrong = String((Number(created.code) + 1) % 1_000_000).padStart(6, '0');
    assert.equal((await appCall('POST', '/pair', { code: wrong })).data.code, 'BAD_CODE');
    // У кассы нет вошедшего сотрудника — экраны бизнеса всё равно узнают о подключении, статусах и сессиях (тема pc-hall)
    const liveLib = await import('../core/live/index.js');
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe(1, undefined, (ev) => liveTopics.push(...ev.topics));
    const settle = async () => {
      await new Promise((r) => setTimeout(r, 300));
      return liveTopics.splice(0);
    };
    const paired = (await appCall('POST', '/pair', { code: created.code, version: '0.1.0', machine: 'ADMIN-PC' })).data;
    assert.ok((await settle()).includes('pc-hall'), 'подключение кассы');
    assert.ok(typeof paired.key === 'string' && paired.key.length >= 40);
    assert.equal(paired.app.name, 'ПК-зал Tillo');
    assert.equal((await appCall('POST', '/pair', { code: created.code })).data.code, 'BAD_CODE', 'код одноразовый');
    const key = paired.key as string;
    const stored = (await pool.query('SELECT token_hash FROM club_apps WHERE id = $1', [created.id])).rows[0].token_hash as string;
    assert.ok(stored.length === 64 && stored !== key, 'в базе — только хеш ключа');
    assert.equal((await appCall('GET', '/me')).status, 401);
    assert.equal((await appCall('GET', '/me', undefined, key)).data.app.name, 'ПК-зал Tillo');
    // Модуль выключили — касса получает «модуль выключен», ключ не отзывается; включили — работает дальше
    await setModules(mods0.filter((m) => m !== 'pchall'));
    const off = await appCall('GET', '/me', undefined, key);
    assert.deepEqual([off.status, off.data.code], [403, 'MODULE_OFF']);
    await setModules([...mods0, 'pchall']);
    assert.equal((await appCall('GET', '/me', undefined, key)).status, 200);

    // Компьютеры: список целиком; убранный из приложения пропадает из CRM
    assert.equal((await appCall('PUT', '/pcs', { pcs: [{ extId: 'pc-1', name: 'ПК 1', zone: 'VIP', specs: 'RTX 4070' }, { extId: 'pc-2', name: 'ПК 2' }, { extId: 'pc-3', name: 'ПК 3' }] }, key)).data.pcs, 3);
    assert.equal((await appCall('PUT', '/pcs', { pcs: [{ extId: 'pc-1', name: 'ПК 1', zone: 'VIP', specs: 'RTX 4070' }, { extId: 'pc-2', name: 'ПК 2' }] }, key)).data.pcs, 2);
    await settle();
    await appCall('POST', '/heartbeat', { version: '0.1.1', pcs: [{ extId: 'pc-1', status: 'busy' }, { extId: 'pc-2', status: 'free' }] }, key);
    assert.ok((await settle()).includes('pc-hall'), 'статусы компьютеров поменялись');
    await appCall('POST', '/heartbeat', { version: '0.1.1', pcs: [{ extId: 'pc-1', status: 'busy' }, { extId: 'pc-2', status: 'free' }] }, key);
    assert.deepEqual(await settle(), [], 'тот же статус — без события');
    let hall = await rpc(owner).pchall.overview();
    const app = hall.apps.find((a: any) => a.id === created.id)!;
    assert.deepEqual([app.status, app.online, app.version, app.machine], ['active', true, '0.1.1', 'ADMIN-PC']);
    assert.deepEqual(hall.pcs.map((p: any) => [p.name, p.status]), [['ПК 2', 'free'], ['ПК 1', 'busy']]);

    // Сессии: принятые, повторы, отклонённые с причиной
    const before = await report(owner, {});
    const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
    const s1 = { extId: 'S-1', pcExtId: 'pc-1', startedAt: iso(60), endedAt: iso(5), minutes: 55, amount: 22000, discount: 2000, cash: 12000, card: 10000, operator: 'Кассир ПК', tariff: 'VIP час' };
    const s2 = { extId: 'S-2', pcExtId: 'pc-2', startedAt: iso(30), endedAt: iso(1), minutes: 29, amount: 15000, other: 15000, customerName: 'Гость ПК' };
    const bad = { extId: 'S-3', startedAt: iso(10), endedAt: iso(0), minutes: 10, amount: 5000, cash: 1000 };
    const future = { extId: 'S-5', startedAt: iso(0), endedAt: iso(-60), minutes: 60, amount: 5000, cash: 5000 };
    const up = (await appCall('POST', '/sessions', { sessions: [s1, s2, bad, { extId: 'S-4', minutes: 'x' }, future, s1] }, key)).data;
    assert.deepEqual(up.accepted, ['S-1', 'S-2']);
    assert.ok((await settle()).includes('pc-hall'), 'сессии кассы');
    liveSub.unsubscribe();
    assert.deepEqual(up.duplicates, ['S-1']);
    assert.deepEqual(up.rejected.map((r: any) => r.extId), ['S-3', 'S-4', 'S-5']);
    assert.match(up.rejected[0].error, /не равны сумме/);
    assert.deepEqual((await appCall('POST', '/sessions', { sessions: [s1] }, key)).data.duplicates, ['S-1'], 'повторная пачка ничего не дублирует');
    assert.equal(Number((await pool.query(`SELECT COUNT(*) FROM pc_sessions WHERE ext_id IN ('S-1', 'S-2')`)).rows[0].count), 2);

    // Отчёт за период: выручка ПК-зала и деньги по каналам; смена сайта — без них
    const after = await report(owner, {});
    assert.equal(after.kpi.revenue - before.kpi.revenue, 37000);
    assert.equal(after.directions.pcRevenue - (before.directions.pcRevenue ?? 0), 37000);
    assert.equal(after.cash.pcHall - before.cash.pcHall, 12000);
    assert.equal(after.card.pcHall - before.card.pcHall, 10000);
    assert.equal(after.cash.totalIn - before.cash.totalIn, 12000);
    assert.equal((await report(owner, { shift: 'current' })).cash.pcHall, 0);
    const list = await rpc(owner).pchall.sessions({});
    const row = list.find((x: any) => x.extId === 'S-1')!;
    assert.deepEqual([row.pcName, row.minutes, row.amount, row.operator], ['ПК 1', 55, 22000, 'Кассир ПК']);
    assert.equal((await asApi(rpc().pchall.sessions({}))).status, 403);
    hall = await rpc(owner).pchall.overview();
    assert.ok(hall.today.revenue >= 37000);

    // Баланс гостя: пополнение — деньги и выручка сразу; часть сессии с баланса второй раз в выручку не идёт
    const rep0 = await report(owner, {});
    const t1 = { extId: 'T-1', guestExtId: 'g-1', guestName: 'Азиз', guestPhone: '+998901230001', amount: 50000, bonus: 5000, cash: 30000, card: 20000, at: iso(30), balanceAfter: 55000, operator: 'Кассир ПК' };
    const tBad = { extId: 'T-2', guestExtId: 'g-1', amount: 10000, cash: 1000, at: iso(20) };
    const tu = (await appCall('POST', '/topups', { topups: [t1, tBad, { extId: 'T-3' }, t1] }, key)).data;
    assert.deepEqual([tu.accepted, tu.duplicates, tu.rejected.map((r: any) => r.extId)], [['T-1'], ['T-1'], ['T-2', 'T-3']]);
    const s6 = { extId: 'S-6', pcExtId: 'pc-1', startedAt: iso(25), endedAt: iso(2), minutes: 23, amount: 20000, cash: 5000, balance: 15000, guestExtId: 'g-1', balanceAfter: 40000, customerName: 'Азиз' };
    const noGuest = { extId: 'S-7', startedAt: iso(25), endedAt: iso(2), minutes: 23, amount: 5000, balance: 5000 };
    const up2 = (await appCall('POST', '/sessions', { sessions: [s6, noGuest] }, key)).data;
    assert.deepEqual(up2.accepted, ['S-6']);
    assert.match(up2.rejected[0].error, /без гостя/);
    // Старое событие, пришедшее позже (приложение было без интернета), баланс не перезаписывает
    await appCall('POST', '/topups', { topups: [{ extId: 'T-4', guestExtId: 'g-1', amount: 1000, cash: 1000, at: iso(40), balanceAfter: 1000 }] }, key);
    assert.equal(Number((await pool.query(`SELECT balance FROM pc_guests WHERE ext_id = 'g-1'`)).rows[0].balance), 40000);
    // Возврат остатка гостю — деньги из кассы приложения; бонуса у возврата не бывает
    assert.match((await appCall('POST', '/topups', { topups: [{ extId: 'T-9', kind: 'refund', guestExtId: 'g-1', amount: 1000, bonus: 1, cash: 1000, at: iso(1) }] }, key)).data.rejected[0].error, /бонуса/);
    await appCall('POST', '/topups', { topups: [{ extId: 'T-5', kind: 'refund', guestExtId: 'g-1', amount: 10000, cash: 10000, at: iso(1), balanceAfter: 30000 }] }, key);
    const rep1 = await report(owner, {});
    assert.equal(rep1.directions.pcRevenue - rep0.directions.pcRevenue, 50000 + 1000 - 10000 + (20000 - 15000));
    assert.equal(rep1.cash.pcHall - rep0.cash.pcHall, 30000 + 1000 - 10000 + 5000);
    assert.equal(rep1.card.pcHall - rep0.card.pcHall, 20000);
    hall = await rpc(owner).pchall.overview();
    assert.deepEqual(hall.balances, { guests: 1, total: 30000 });
    assert.equal(hall.today.topups, 41000);
    assert.deepEqual((await rpc(owner).pchall.guests()).map((g: any) => [g.name, g.phone, g.balance]), [['Азиз', '+998901230001', 30000]]);
    const tops = await rpc(owner).pchall.topups({});
    assert.deepEqual(tops.map((x: any) => [x.extId, x.kind, x.amount]), [['T-5', 'refund', 10000], ['T-1', 'topup', 50000], ['T-4', 'topup', 1000]]);
    assert.equal((await rpc(owner).pchall.sessions({})).find((x: any) => x.extId === 'S-6')!.balance, 15000);
    assert.equal((await asApi(rpc().pchall.topups({}))).status, 403);
    // Сданная смена кассы приложения: на сайте — кто сдал, сколько должно быть и расхождение; повтор не дублирует
    const sh = { extId: 'SH-1', openedAt: iso(300), closedAt: iso(5), openedBy: 'Дильшод', closedBy: 'Дильшод', cashStart: 100000, collected: 30000, cashExpected: 150000, cashCounted: 145000, discrepancy: -5000, cashNet: 80000, cardNet: 20000, sessions: 7, topups: 50000, note: 'не хватает 5 000' };
    const shOut = (await appCall('POST', '/shifts', { shifts: [sh, { ...sh, extId: 'SH-2', closedAt: iso(-60) }, { extId: 'SH-3' }, sh] }, key)).data;
    assert.deepEqual(shOut.accepted, ['SH-1']);
    assert.deepEqual(shOut.duplicates, ['SH-1']);
    assert.deepEqual(shOut.rejected.map((r: any) => r.extId), ['SH-2', 'SH-3']);
    assert.match(shOut.rejected[0].error, /из будущего/);
    const withShifts = await rpc(owner).pchall.overview();
    assert.deepEqual(withShifts.shifts.map((x: any) => [x.closedBy, x.collected, x.cashExpected, x.cashCounted, x.discrepancy, x.sessions]), [['Дильшод', 30000, 150000, 145000, -5000, 7]]);
    // Цены зала: пока прайса на сайте нет, касса ведёт их сама и сообщает сайту — владелец берёт их за основу
    assert.equal((await appCall('GET', '/prices', undefined, key)).data.code, 'NO_PRICES');
    const localPrices = { tariffs: [{ zone: '', hourlyRate: 12000, bands: [] }], packages: [{ name: '3 часа', zone: '', minutes: 180, untilMinute: null, price: 30000, saleFrom: null, saleTo: null }] };
    assert.equal((await appCall('POST', '/heartbeat', { pcs: [], prices: localPrices }, key)).data.pricesVersion, 0);
    let pv = await rpc(owner).pchall.prices();
    assert.deepEqual([pv.prices, pv.reported, pv.zones], [null, localPrices, ['VIP']]);
    assert.equal((await asApi(rpc().pchall.savePrices(localPrices))).status, 403, 'цены задаёт владелец или администратор');
    // Без общего тарифа, с повтором зоны или с пакетом без длительности — не сохраняется
    assert.equal((await asApi(rpc(owner).pchall.savePrices({ tariffs: [{ zone: 'VIP', hourlyRate: 20000 }] }))).status, 400);
    assert.equal((await asApi(rpc(owner).pchall.savePrices({ tariffs: [{ zone: '', hourlyRate: 1 }, { zone: 'vip', hourlyRate: 2 }, { zone: 'VIP', hourlyRate: 3 }] }))).status, 400);
    assert.equal((await asApi(rpc(owner).pchall.savePrices({ tariffs: [{ zone: '', hourlyRate: 1 }], packages: [{ name: 'Ночь', price: 1 }] }))).status, 400);
    pv = await rpc(owner).pchall.savePrices({ tariffs: [{ zone: '', hourlyRate: 15000 }, { zone: 'VIP', hourlyRate: 20000, bands: [{ from: 1320, to: 480, hourlyRate: 16000 }] }], packages: [{ name: 'Ночь', untilMinute: 480, price: 40000, saleFrom: 1320, saleTo: 120 }] });
    assert.equal(pv.prices!.version, 1);
    const nightKey = pv.prices!.packages[0].key as string;
    assert.match(nightKey, /^[0-9a-f-]{36}$/, 'пакету — постоянный номер');
    // Касса узнаёт о новом прайсе из heartbeat и забирает его
    assert.equal((await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.pricesVersion, 1);
    let appP = (await appCall('GET', '/prices', undefined, key)).data;
    assert.deepEqual([appP.version, appP.tariffs.length, appP.packages[0].key, appP.packages[0].zone, appP.packages[0].minutes], [1, 2, nightKey, '', null]);
    assert.equal((await appCall('GET', '/prices')).status, 401);
    // Изменённый пакет сохраняет номер — касса поймёт, что это тот же пакет
    pv = await rpc(owner).pchall.savePrices({ tariffs: pv.prices!.tariffs, packages: [{ ...pv.prices!.packages[0], price: 45000 }, { name: '5 часов', minutes: 300, price: 50000 }] });
    appP = (await appCall('GET', '/prices', undefined, key)).data;
    assert.deepEqual(appP.packages.map((p: any) => [p.key === nightKey, p.price]), [[true, 45000], [false, 50000]]);
    assert.equal(appP.version, 2);
    // Дни недели промежутка: сохраняются и доходят до кассы; день вне 0…6 — отказ
    assert.equal((await asApi(rpc(owner).pchall.savePrices({ tariffs: [{ zone: '', hourlyRate: 15000, bands: [{ from: 1080, to: 1380, hourlyRate: 20000, days: [7] }] }], packages: [] }))).status, 400);
    await rpc(owner).pchall.savePrices({ tariffs: [{ zone: '', hourlyRate: 15000, bands: [{ from: 1080, to: 1380, hourlyRate: 20000, days: [5, 6, 0] }] }], packages: pv.prices!.packages });
    appP = (await appCall('GET', '/prices', undefined, key)).data;
    assert.deepEqual(appP.tariffs[0].bands[0].days, [5, 6, 0]);
    assert.equal(appP.version, 3);
    // Бар в кассе зала: каталог с сайта, продажи кассы — обычные продажи бара со списанием склада
    const cola = await rpc(owner).products.save({ name: 'Кола 0,5', price: 8000, costPrice: 5000, trackStock: true, stockQty: 10 });
    const chips = await rpc(owner).products.save({ name: 'Чипсы', price: 12000, costPrice: 7000, trackStock: true, stockQty: 1 });
    const hb1 = (await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.productsHash;
    assert.match(hb1, /^[0-9a-f]{32}$/);
    const cat = (await appCall('GET', '/products', undefined, key)).data.products;
    assert.deepEqual(cat.filter((x: any) => [cola.id, chips.id].includes(x.id)).map((x: any) => [x.name, x.price, x.trackStock, x.stock]), [['Кола 0,5', 8000, true, 10], ['Чипсы', 12000, true, 1]]);
    assert.equal((await appCall('GET', '/products')).status, 401);
    const barRep0 = await report(owner, {});
    // Две колы и две пачки чипсов (на сайте пачка одна — касса продала, значит продано: склад уходит в минус).
    // 20 000 — наличными, 20 000 — с баланса гостя (эти деньги уже пришли пополнением)
    const bs = { extId: 'B-1', at: iso(3), operator: 'Дильшод', pcName: 'ПК 1', guestExtId: 'g-1', guestName: 'Азиз', items: [{ productId: cola.id, name: 'Кола 0,5', price: 8000, qty: 2 }, { productId: chips.id, name: 'Чипсы', price: 12000, qty: 2 }], total: 40000, cash: 20000, balance: 20000 };
    const barOut = (await appCall('POST', '/bar-sales', { sales: [bs, { ...bs, extId: 'B-2', cash: 1 }, { ...bs, extId: 'B-3', items: [{ productId: 999999, name: 'Пропавший', price: 40000, qty: 1 }] }, bs] }, key)).data;
    assert.deepEqual(barOut.accepted, ['B-1']);
    assert.deepEqual(barOut.duplicates, ['B-1']);
    assert.deepEqual(barOut.rejected.map((r: any) => r.extId), ['B-2', 'B-3']);
    assert.match(barOut.rejected[1].error, /Пропавший/);
    const prods = await rpc(owner).products.list();
    assert.deepEqual([prods.find((x: any) => x.id === cola.id)!.stockQty, prods.find((x: any) => x.id === chips.id)!.stockQty], [8, -1]);
    const barRep1 = await report(owner, {});
    assert.equal(barRep1.directions.barRevenue - barRep0.directions.barRevenue, 20000, 'с баланса — не выручка бара: она пришла пополнением');
    assert.equal(barRep1.directions.cogs - barRep0.directions.cogs, 2 * 5000 + 2 * 7000);
    assert.equal(barRep1.cash.bar - barRep0.cash.bar, 20000);
    // Из какой кассы и под каким номером — в таблице модуля; в продаже — только «чек ведёт касса ПК-зала»
    const pcSale = (await pool.query(`SELECT s.id, s.total, b.balance, s.payment_method, s.shift_id, s.note, s.kept_by FROM sales s JOIN pc_bar_sales b ON b.sale_id = s.id WHERE b.ext_id = 'B-1'`)).rows[0];
    assert.deepEqual([Number(pcSale.total), Number(pcSale.balance), pcSale.payment_method, pcSale.shift_id, pcSale.kept_by], [20000, 20000, 'cash', null, 'pchall']);
    assert.match(pcSale.note, /Касса ПК-зала · ПК 1 · Азиз/);
    // Деньги — в кассе зала: на сайте такую продажу не удалить и не вернуть
    const del = (await asApi(rpc(admin).sales.remove({ id: pcSale.id, reason: 'ошибка' }))).data;
    assert.deepEqual([del.code, del.error], ['KEPT_SALE', 'Продажа из кассы ПК-зала — её деньги в кассе зала, здесь она не удаляется']);
    // Каталог изменился (остаток) — касса узнаёт по отпечатку
    assert.notEqual((await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.productsHash, hb1);
    // Вход в кассу логином Tillo: список тех, кто может работать в кассе, и проверка пароля через сайт
    const hallStaff = (await appCall('GET', '/staff', undefined, key)).data.staff;
    const opdRow = hallStaff.find((x: any) => x.login === 'opd');
    assert.deepEqual([opdRow?.name, opdRow?.role], ['Кассир Д', 'operator']);
    assert.ok(hallStaff.some((x: any) => x.role === 'admin'), 'владелец и администраторы — администраторы кассы');
    assert.ok(!hallStaff.some((x: any) => x.login === 'master1'), 'мастер салона кассу не ведёт');
    assert.ok(!hallStaff.some((x: any) => 'password_hash' in x || 'passwordHash' in x), 'хешей паролей касса не получает');
    assert.equal((await appCall('GET', '/staff')).status, 401);
    assert.equal((await appCall('POST', '/staff/login', {})).status, 401, 'без ключа кассы — нет доступа, поля даже не проверяются');
    const hallLogin = (await appCall('POST', '/staff/login', { login: ' OPD ', password: 'opd-password' }, key)).data;
    assert.deepEqual([hallLogin.userId, hallLogin.role, hallLogin.version], [opdRow.userId, 'operator', opdRow.version]);
    assert.equal((await appCall('POST', '/staff/login', { login: 'opd', password: 'wrong-pass' }, key)).data.code, 'BAD_CREDENTIALS');
    assert.equal((await appCall('POST', '/staff/login', { login: 'master1', password: 'master-pass-1' }, key)).data.code, 'NOT_HALL_STAFF');
    assert.equal((await appCall('POST', '/staff/login', { login: 'op2', password: 'op2-password' }, key)).data.code, 'NOT_HALL_STAFF', 'сотрудник другого бизнеса');
    const hbStaff = (await appCall('POST', '/heartbeat', { pcs: [] }, key)).data.staffHash;
    assert.ok(typeof hbStaff === 'string' && hbStaff.includes(String(opdRow.userId)));
    // Гость сел играть на деньги с баланса: событий пока нет, но касса сообщает баланс «на сейчас».
    // Незнакомого облаку гостя такой баланс не заводит
    await appCall('POST', '/heartbeat', { pcs: [], guests: [{ extId: 'g-1', balance: 18000 }, { extId: 'g-unknown', balance: 5000 }] }, key);
    assert.deepEqual((await rpc(owner).pchall.overview()).balances, { guests: 1, total: 18000 });
    assert.equal((await appCall('POST', '/heartbeat', { guests: [{ extId: 'g-1', balance: -1 }] }, key)).status, 400);
    // Событие старше этого баланса его не перезаписывает; сессия закончилась позже — её баланс берётся
    await appCall('POST', '/topups', { topups: [{ extId: 'T-6', guestExtId: 'g-1', amount: 500, cash: 500, at: iso(30), balanceAfter: 77 }] }, key);
    assert.equal(Number((await pool.query(`SELECT balance FROM pc_guests WHERE ext_id = 'g-1'`)).rows[0].balance), 18000);
    await appCall('POST', '/heartbeat', { guests: [{ extId: 'g-1', balance: 30000 }] }, key);
    // Приложение после переустановки берёт балансы из облака
    assert.deepEqual((await appCall('GET', '/guests', undefined, key)).data.guests.map((g: any) => [g.extId, g.balance]), [['g-1', 30000]]);

    // Онлайн-пополнение: без подключённой онлайн-оплаты ссылки не будет; касса узнаёт об этом из heartbeat
    assert.deepEqual((await appCall('POST', '/heartbeat', {}, key)).data.online, { on: false, provider: '', title: '', test: false });
    assert.equal((await appCall('POST', '/online-topups', { guestExtId: 'g-1', guestName: 'Азиз', amount: 20000 }, key)).data.code, 'ONLINE_OFF');
    // Постоянное подключение (глава 42): без ключа и с чужим адресом — отказ обычным ответом; с ключом сразу приходят метки
    assert.deepEqual(await refused('/api/club-app/live'), [401, 'APP_REVOKED']);
    assert.deepEqual(await refused('/api/club-app/nope', key), [404, 'NOT_FOUND']);
    await setModules(mods0.filter((m) => m !== 'pchall'));
    assert.deepEqual(await refused('/api/club-app/live', key), [403, 'MODULE_OFF']);
    await setModules([...mods0, 'pchall']);
    const live = await openLive(key);
    const first = await live.news();
    if (RECORD) recorded['WS /live'] = shapeOf(first);
    else assert.deepEqual(lostFields(contract['WS /live'].response!, first), [], 'метки по постоянному подключению — тоже договор с кассой');
    seen.add('WS /live');
    assert.deepEqual([first.t, first.online.on, first.onlineTopupsPaid], ['news', false, 0]);
    const meta = (await appCall('POST', '/heartbeat', {}, key)).data;
    assert.deepEqual([first.pricesVersion, first.productsHash, first.staffHash], [meta.pricesVersion, meta.productsHash, meta.staffHash], 'метки те же, что в ответе на отметку');
    // Фирменный стиль (глава 63): подключили услугу — касса узнаёт сама и забирает цвет и логотип; WebP компьютеры не читают
    assert.deepEqual([meta.brand, (await appCall('GET', '/brand', undefined, key)).data], ['', { mark: '', brand: null }]);
    const logo = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(64, 7)]);
    await rpc(owner).brand.save({ slug: 'pk-zal', color: 'violet', title: '', greeting: '', backdrop: 'glow' });
    await rpc(owner).brand.setPicture({ kind: 'logo', file: new File([logo], 'x.png') });
    await pool.query(`INSERT INTO business_extras (business_id, extra) VALUES (1, 'brand')`);
    await rpc(owner).brand.save({ slug: 'pk-zal', color: 'teal', title: '', greeting: '', backdrop: 'glow' });
    const { brand: mark } = await live.news();
    assert.match(mark, /^teal-[0-9a-f]{16}$/);
    const look = (await appCall('GET', '/brand', undefined, key)).data;
    assert.deepEqual(look, { mark, brand: { accent: '#1fa3a3', logo: { hash: mark.slice(5), data: logo.toString('base64') } } });
    assert.equal((await appCall('GET', '/brand')).status, 401);
    await rpc(owner).brand.setPicture({ kind: 'logo', file: new File([Buffer.concat([Buffer.from('RIFF0000WEBPVP8 '), Buffer.alloc(64)])], 'x.webp') });
    assert.notEqual((await live.news()).brand, mark);
    assert.equal((await appCall('GET', '/brand', undefined, key)).data.brand.logo, null);
    await pool.query(`DELETE FROM business_extras WHERE business_id = 1`);
    await pool.query(`DELETE FROM business_brand WHERE business_id = 1`);
    // Запросы по подключению — те же обработчики: ответ, ошибка проверки, чужой раздел
    assert.deepEqual(await live.call('GET', '/me'), await appCall('GET', '/me', undefined, key).then((r) => ({ status: r.status, data: { ...r.data, serverTime: undefined } })));
    assert.equal((await live.call('POST', '/online-topups', { guestExtId: 'g-1', amount: 500 })).data.code, 'VALIDATION');
    for (const path of ['/../users', '/pair', '/live', '/me/../../users', '//users', '/%2e%2e/users']) assert.equal((await live.call('GET', path)).status, 404, path);
    await rpc(owner).payments.integrations.save({ kind: 'online', provider: 'test' });
    assert.equal((await live.news()).online.on, true, 'включили онлайн-оплату — касса узнала сама');
    assert.deepEqual((await appCall('POST', '/heartbeat', {}, key)).data.online, { on: true, provider: 'test', title: 'Тестовая оплата', test: true });
    assert.equal((await appCall('POST', '/online-topups', { guestExtId: 'g-1', amount: 500 }, key)).status, 400, 'онлайн — от 1 000 сум');
    assert.equal((await appCall('POST', '/online-topups', { guestExtId: 'g-1', amount: 20000 })).status, 401);
    const ot = await appCall('POST', '/online-topups', { guestExtId: 'g-1', guestName: 'Азиз', amount: 20000 }, key);
    assert.equal(ot.status, 201);
    assert.deepEqual([ot.data.status, ot.data.amount, ot.data.applied, ot.data.guestExtId, ot.data.test], ['pending', 20000, false, 'g-1', true]);
    // Пока гость не заплатил, зачислять нечего и подтвердить зачисление нельзя
    assert.deepEqual((await appCall('GET', '/online-topups', undefined, key)).data.topups, []);
    assert.equal((await appCall('POST', `/online-topups/${ot.data.id}/applied`, {}, key)).data.code, 'NOT_PAID');
    // Гость оплатил на странице банка
    const paidAt = Date.now();
    await ok('POST', `/public/pay/test/${ot.data.payUrl.split('/pay/test/')[1]}/pay`);
    assert.equal((await live.news()).onlineTopupsPaid, 1);
    assert.ok(Date.now() - paidAt < 1500, 'оплату касса узнаёт сразу, а не при следующем обмене');
    assert.deepEqual((await appCall('GET', '/online-topups', undefined, key)).data.topups.map((t: any) => [t.id, t.status, t.amount, t.guestExtId, t.applied]), [[ot.data.id, 'paid', 20000, 'g-1', false]]);
    assert.equal((await appCall('GET', `/online-topups/${ot.data.id}`, undefined, key)).data.status, 'paid');
    // Кассир сайта такую оплату «не проведённой» не видит — её проводит касса зала
    assert.ok(!(await rpc(owner).payments.online.list({ state: "unused" })).some((x: any) => x.description.startsWith('Пополнение баланса ПК-зала')));
    assert.ok((await rpc(owner).payments.online.list({})).some((x: any) => x.description === 'Пополнение баланса ПК-зала: Азиз' && x.status === 'paid'));
    // Касса зачислила и подтвердила; повторное подтверждение — не ошибка
    await appCall('POST', `/online-topups/${ot.data.id}/applied`, {}, key);
    assert.equal((await appCall('POST', `/online-topups/${ot.data.id}/applied`, {}, key)).status, 200);
    assert.deepEqual((await appCall('GET', '/online-topups', undefined, key)).data.topups, []);
    assert.equal((await appCall('GET', `/online-topups/${ot.data.id}`, undefined, key)).data.applied, true);
    assert.equal((await appCall('GET', '/online-topups/999999', undefined, key)).status, 404);
    await rpc(owner).payments.integrations.remove({ kind: 'online' });

    // Лицензия кассы: без ключа подписи сервер лицензий не выдаёт (касса работает без проверки); с ключом — подписанная, действует неделю
    assert.deepEqual((await appCall('GET', '/license?machine=KASSA-1', undefined, key)).data, { configured: false });
    const { config } = await import('../config.js');
    const { generateKeyPairSync, verify: verifySig } = await import('node:crypto');
    const kp = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    (config as { licenseSigningKey: string }).licenseSigningKey = kp.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const lic = (await appCall('GET', `/license?machine=${encodeURIComponent((await pool.query('SELECT machine FROM club_apps ORDER BY id DESC LIMIT 1')).rows[0].machine)}`, undefined, key)).data;
    assert.equal(lic.configured, true);
    const payload = JSON.parse(lic.payload);
    assert.deepEqual([payload.v, payload.pcs, payload.state === 'expired'], [1, 100, false]);
    assert.ok(Date.parse(payload.until) - Date.parse(payload.issuedAt) === 7 * 86_400_000);
    const ok1 = verifySig('sha256', Buffer.from(`tillo-license|${lic.payload}`), { key: kp.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(lic.signature, 'base64'));
    const tampered = verifySig('sha256', Buffer.from(`tillo-license|${lic.payload.replace('"pcs":100', '"pcs":999')}`), { key: kp.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(lic.signature, 'base64'));
    assert.deepEqual([ok1, tampered], [true, false], 'подпись верна, правка лицензии её ломает');
    assert.equal((await rpc(owner).pchall.overview()).apps[0].suspectMachine, null);
    // Ключ пришёл с другого компьютера — сайт запоминает, владелец увидит предупреждение
    await appCall('GET', '/license?machine=ДРУГОЙ-ПК', undefined, key);
    assert.equal((await rpc(owner).pchall.overview()).apps[0].suspectMachine, 'ДРУГОЙ-ПК');
    assert.equal((await appCall('GET', '/license')).status, 401);
    (config as { licenseSigningKey: string }).licenseSigningKey = '';

    // Постоплата по уровню доверия: гость зала связан с клиентом по телефону, лимит долга зависит от уровня клиента
    let credit = await rpc(owner).pchall.credit();
    assert.deepEqual([credit.configured, credit.levels.map((l: any) => l.name), credit.levels.map((l: any) => l.suggested)], [false, ['Новичок', 'Постоянный', 'Проверенный', 'VIP'], [0, 0, 50000, 150000]]);
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, [], 'пока лимиты не заданы — долга нет');
    const opt = (await loginToken({ username: 'opt', password: 'opt-password' }));
    const trustCfg = await rpc(owner).trust.settings();
    const saveTrust = (patch: object) => asApi(rpc(owner).trust.saveSettings(({ ...Object.fromEntries(['on', 'debtMin', 'levels', 'presets', 'weights', 'longSessionMin', 'offpeakFrom', 'offpeakTo'].map((k) => [k, (trustCfg as any)[k]])), ...patch }) as any));
    const gc = await rpc(owner).customers.create({ name: 'Азиз из клуба', phone: '+998 90 123 00 01', consent: true });
    assert.equal((await asApi(rpc(owner).pchall.saveCredit({ limits: [{ level: 'Волшебник', limit: 1000 }] }))).status, 400);
    assert.equal((await asApi(rpc(owner).pchall.saveCredit({ limits: [{ level: 'VIP', limit: 5 }, { level: 'vip', limit: 6 }] }))).status, 400);
    assert.equal((await asApi(rpc('').pchall.saveCredit({ limits: [] }))).status, 401);
    credit = await rpc(owner).pchall.saveCredit({ limits: [{ level: 'Проверенный', limit: 50000 }, { level: 'VIP', limit: 150000 }] });
    assert.deepEqual(credit.levels.map((l: any) => l.limit), [0, 0, 50000, 150000]);
    while (!(await live.news()).credit); // лимиты поменяли — касса перечитает их сразу (до этого могли прийти метки об оплате)
    // Программа баллов доверия выключена — лимитов нет, даже если они заданы
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, []);
    assert.equal((await saveTrust({ on: true })).status, 200);
    // Включена, но у клиента мало баллов (Новичок) — лимита нет; дали 160 баллов — «Проверенный»
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, []);
    await rpc(opt).trust.adjust({ id: gc.id, delta: 160, reason: 'Проверка постоплаты' });
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, [{ extId: 'g-1', level: 'Проверенный', limit: 50000 }]);
    await rpc(opt).trust.adjust({ id: gc.id, delta: 300, reason: 'Ещё' });
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, [{ extId: 'g-1', level: 'VIP', limit: 150000 }]);
    // «Под наблюдением» — долга нет, как бы ни были высоки баллы
    await rpc(owner).customers.update({ id: gc.id, name: 'Азиз из клуба', phone: '+998 90 123 00 01', consent: true, trustStatus: 'watch', statusReason: 'Проверка постоплаты' });
    assert.deepEqual((await appCall('GET', '/credit', undefined, key)).data.guests, []);
    assert.equal((await appCall('GET', '/credit')).status, 401);
    await saveTrust({ on: false });

    // Отключили — ключ не действует; новый код — подключается заново
    await rpc(owner).pchall.apps.revoke({ id: created.id });
    assert.equal(await live.closed, 4401, 'подключение закрылось само');
    assert.equal((await appCall('GET', '/me', undefined, key)).data.code, 'APP_REVOKED');
    const again = await rpc(owner).pchall.apps.newCode({ id: created.id });
    const key2 = (await appCall('POST', '/pair', { code: again.code })).data.key;
    assert.equal((await appCall('GET', '/me', undefined, key2)).status, 200);
    assert.equal((await appCall('GET', '/me', undefined, key)).status, 401, 'старый ключ так и не действует');

    // Договор с кассой: записать форму ответов или проверить, что сверены все вызовы и запросы кассы принимаются
    if (RECORD) {
      const fresh: Contract = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'));
      for (const [name, shape] of Object.entries(recorded)) fresh[name] = { ...fresh[name], response: shape };
      writeFileSync(CONTRACT_FILE, JSON.stringify(Object.fromEntries(Object.entries(fresh).sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n');
      return;
    }
    const unchecked = Object.keys(contract).filter((n) => contract[n].response && !seen.has(n));
    assert.deepEqual(unchecked, [], 'эти вызовы кассы тест больше не делает — договор по ним не сверяется');
    for (const [name, c] of Object.entries(contract)) {
      if (!c.requestExample) continue;
      const [method, path] = name.split(' ');
      // Номер в пути — любой существующий не нужен: проверяем только, что запрос кассы проходит проверку формы
      const r = await appCall(method, path.replace(':id', '1'), method === 'GET' ? undefined : c.requestExample, key2);
      assert.notEqual(r.data?.code, 'VALIDATION', `${name}: сайт отклоняет запрос, который шлёт касса: ${JSON.stringify(r.data)}`);
    }
  });

  test(995, 'ПК-зал на пульте: деньги обновляются, как только касса их прислала; часы и дни сходятся с выручкой; события в ленте', { skip: nearMidnight }, async () => {
    const root = await loginToken({ username: 'root', password: 'root-password-1' });
    const demo = await rpc(root).platform.demo.create({ kind: 'pc_club', days: 2 });
    for (let i = 0; i < 240 && (await rpc(root).platform.demo.list()).find((x) => x.id === demo.id)!.building; i++) await new Promise((r) => setTimeout(r, 250));
    const boss = await loginToken({ username: demo.login, password: demo.password });
    const app = await rpc(boss).pchall.apps.create({ name: 'Касса 2' });
    const send = async (path: string, body: unknown, key = '') => {
      const r = await fetch(`${base}/club-app${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App-Key': key }, body: JSON.stringify(body) });
      const data = (await r.json()) as { key: string; accepted: string[] };
      assert.ok(r.ok, `${path}: ${r.status}`);
      return data;
    };
    const { key } = await send('/pair', { code: app.code });
    const revenue = async () => (await rpc(boss).reports.summary()).today!.revenue;
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const before = await revenue();
    assert.equal(await revenue(), before, 'второй запрос — из кэша');
    // Сессия и пополнение журнал оплат сайта не трогают — раньше шапка и пульт показывали старую выручку из кэша
    await send('/sessions', { sessions: [{ extId: 'live-1', pcName: 'ПК 1', startedAt: at(61), endedAt: at(1), minutes: 60, amount: 12_000, cash: 12_000, card: 0, other: 0, operator: 'Алишер' }] }, key);
    assert.equal(await revenue(), before + 12_000);
    await send('/topups', { topups: [{ extId: 'live-2', kind: 'topup', guestExtId: 'g-live', guestName: 'Лола', amount: 20_000, bonus: 0, cash: 20_000, card: 0, other: 0, at: at(1), balanceAfter: 20_000, operator: 'Алишер' }] }, key);
    assert.equal(await revenue(), before + 32_000);
    const kpi = (await rpc(boss).reports.full({ brief: true })).kpi;
    assert.ok(kpi.checksCount >= 2 && kpi.avgCheck <= 100_000, `средний чек — по всем приёмам денег, а не только бару: ${kpi.avgCheck}`);

    // Часы и дни — те же деньги, что итог (сравнение «к вчера на это время» считается по часам)
    const day = (ago: number) => new Date(Date.now() + 5 * 3_600_000 - ago * 86_400_000).toISOString().slice(0, 10);
    const yesterday = { from: day(1), to: day(1) };
    for (const brief of [true, false]) {
      const r = await rpc(boss).reports.full({ ...yesterday, ...(brief ? { brief: true } : {}) });
      assert.ok(r.kpi.revenue > 0);
      assert.equal(r.byHour.reduce((a, h) => a + h.revenue, 0), r.kpi.revenue, `по часам, ${brief ? 'пульт' : 'отчёт'}`);
    }
    const days = await rpc(boss).reports.full({ from: day(2), to: day(1) });
    assert.equal(days.days.reduce((a, d) => a + Number(d.totalRevenue), 0), days.kpi.revenue, 'по дням');
    const feed = (await rpc(boss).reports.activity({})).rows;
    assert.ok(feed.some((x) => x.kind === 'pc_close' && x.place === 'ПК 1' && x.by === 'Алишер'));
    assert.ok(feed.some((x) => x.kind === 'pc_topup' && x.client === 'Лола' && x.amount === 20_000));
    // Кассиру без отчётов суммы зала в ленте не показываем
    const cashier = await loginToken({ username: demo.staff.cashier, password: demo.password });
    assert.equal((await rpc(cashier).reports.activity({})).rows.some((x) => String(x.kind).startsWith('pc_')), false);

    // Кассы у демо нет — «на связи» её держит сервер; настоящие кассы он не трогает
    const { demoTick } = await import('../core/demo/demo.service.js');
    const { asSystem, query } = await import('../db/pool.js');
    await asSystem(() => query("UPDATE club_apps SET last_seen_at = now() - interval '1 hour' WHERE token_hash IS NOT NULL"));
    const online = async () => (await rpc(boss).pchall.overview()).apps.every((a) => a.online);
    assert.equal(await online(), false);
    await demoTick();
    assert.equal(await online(), true);
    const others = await asSystem(() => query<{ n: number }>("SELECT COUNT(*)::int AS n FROM club_apps WHERE business_id <> $1 AND last_seen_at > now() - interval '1 minute'", [demo.id]));
    assert.equal(others.rows[0].n, 0, 'касса настоящего клуба осталась как была');
    await rpc(root).platform.demo.remove({ id: demo.id });
  });
}
