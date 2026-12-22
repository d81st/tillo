import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, describe, test } from 'node:test';
import { AgentHub } from './agents.js';
import { createHallServer } from './api.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { SimPc } from './sim.js';
import { Staff } from './staff.js';

/** Касса через её адреса — так, как с ней работает экран администратора */

const MIN = 60_000;
const TZ = 300;

describe('адреса кассы', () => {
  const clock = { t: Date.UTC(2026, 10, 16, 12, 0) - TZ * MIN };
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: TZ });
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000 });
  const staff = new Staff(db, () => clock.t);
  const server = createHallServer({ hall, hub, staff });
  const sims: SimPc[] = [];
  let base = '';
  let admin = '';
  let operator = '';

  const call = async (method: string, path: string, body?: unknown, token = admin) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
  };
  const ok = async (method: string, path: string, body?: unknown, token = admin) => {
    const r = await call(method, path, body, token);
    assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  };

  after(async () => {
    for (const s of sims) s.close();
    await hub.close();
    db.close();
  });

  test('первая настройка, вход, права', async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    assert.deepEqual(await ok('GET', '/api/status', undefined, ''), { setup: true, club: 'Tillo' });
    assert.equal((await call('GET', '/api/hall', undefined, '')).status, 401, 'без входа касса ничего не отдаёт');
    assert.equal((await call('POST', '/api/setup', { clubName: 'Arena', login: 'boss', name: 'Шахзод', password: '123' }, '')).data.code, 'VALIDATION');
    const first = await ok('POST', '/api/setup', { clubName: 'Arena', login: 'Boss', name: 'Шахзод', password: 'boss-pass' }, '');
    admin = first.token;
    assert.deepEqual([first.staff.login, first.staff.role], ['boss', 'admin']);
    assert.equal((await call('POST', '/api/setup', { clubName: 'X', login: 'evil', name: 'Гость', password: 'evil-pass' }, '')).data.code, 'SETUP_DONE');
    assert.deepEqual(await ok('GET', '/api/status', undefined, ''), { setup: false, club: 'Arena' });

    // Кассир: работает с залом, но не с настройками
    const op = await ok('POST', '/api/staff', { login: 'kassir', name: 'Дильшод', password: 'kassir-1', role: 'operator' });
    assert.equal((await call('POST', '/api/staff', { login: 'kassir', name: 'Дубль', password: 'kassir-2', role: 'operator' })).data.code, 'DUPLICATE');
    operator = (await ok('POST', '/api/login', { login: 'kassir', password: 'kassir-1' }, '')).token;
    assert.equal((await ok('GET', '/api/me', undefined, operator)).name, 'Дильшод');
    for (const [m, p, b] of [['PUT', '/api/tariffs', { hourlyRate: 1 }], ['POST', '/api/pcs', { name: 'Свой ПК' }], ['GET', '/api/staff', undefined], ['PUT', '/api/club', { clubName: 'Моё' }]] as const) {
      assert.equal((await call(m, p, b, operator)).data.code, 'FORBIDDEN', `${m} ${p}`);
    }

    // Неверный пароль; после пяти подряд вход на минуту закрыт даже с верным
    assert.equal((await call('POST', '/api/login', { login: 'kassir', password: 'nope' }, '')).status, 401);
    for (let i = 0; i < 4; i++) await call('POST', '/api/login', { login: 'kassir', password: 'nope' }, '');
    assert.equal((await call('POST', '/api/login', { login: 'kassir', password: 'kassir-1' }, '')).data.code, 'LOCKED');
    clock.t += 61_000;
    await ok('POST', '/api/login', { login: 'kassir', password: 'kassir-1' }, '');
    // Пароль в базе — не открытым текстом
    assert.ok(!JSON.stringify(db.all('SELECT * FROM staff')).includes('kassir-1'));

    // Единственного администратора нельзя отключить; сменили пароль кассиру — его прежний вход закрыт
    assert.equal((await call('PUT', `/api/staff/${first.staff.id}`, { active: false })).data.code, 'LAST_ADMIN');
    await ok('PUT', `/api/staff/${op.id}`, { password: 'kassir-new' });
    assert.equal((await call('GET', '/api/me', undefined, operator)).status, 401);
    operator = (await ok('POST', '/api/login', { login: 'kassir', password: 'kassir-new' }, '')).token;
    // Выход закрывает ключ
    const extra = (await ok('POST', '/api/login', { login: 'boss', password: 'boss-pass' }, '')).token;
    await ok('POST', '/api/logout', undefined, extra);
    assert.equal((await call('GET', '/api/me', undefined, extra)).status, 401);
  });

  test('рабочий день кассира: зал, смена, время, деньги', async () => {
    // Администратор настраивает зал; кассиру в этой проверке открыта выручка (скрытие — в отдельной проверке ниже)
    await ok('PUT', '/api/rights', { revenue: true });
    await ok('PUT', '/api/tariffs', { hourlyRate: 12_000 });
    await ok('PUT', '/api/tariffs', { zone: 'VIP', hourlyRate: 20_000, bands: [{ from: 1380, to: 480, hourlyRate: 15_000 }] });
    assert.equal((await call('PUT', '/api/tariffs', { hourlyRate: -1 })).data.code, 'VALIDATION');
    const pkg = await ok('POST', '/api/packages', { name: '3 часа', zone: '', minutes: 180, untilMinute: null, price: 25_000 });
    const ids: number[] = [];
    for (const [name, zone] of [['ПК 1', 'Общий'], ['ПК 2', 'Общий'], ['VIP 1', 'VIP']]) {
      const pc = await ok('POST', '/api/pcs', { name, zone });
      assert.match(pc.code, /^\d{6}$/);
      const sim = new SimPc(`${base.replace('http', 'ws')}/agent`, { now: () => clock.t, statusMs: 60_000 });
      await sim.pair(pc.code);
      sims.push(sim);
      ids.push(pc.id);
    }
    let view = await ok('GET', '/api/hall', undefined, operator);
    assert.deepEqual([view.club, view.shift, view.pcs.map((p: any) => p.status), view.tariffs.length, view.packages.length], ['Arena', null, ['free', 'free', 'free'], 2, 1]);

    // Без смены время не продать
    const hour = { pcId: ids[0], guestName: 'Азиз', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } };
    assert.equal((await call('POST', '/api/sessions', hour, operator)).data.code, 'NO_SHIFT');
    const shift = await ok('POST', '/api/shift/open', { cashStart: 100_000 }, operator);
    assert.deepEqual([shift.status, shift.openedBy, shift.cashExpected], ['open', 'Дильшод', 100_000]);
    assert.equal((await call('POST', '/api/shift/open', { cashStart: 0 }, operator)).data.code, 'SHIFT_OPEN');

    // Цена до оплаты, старт, продление пакетом
    assert.deepEqual(await ok('POST', '/api/quote', { pcId: ids[0], purchase: hour.purchase }, operator), { minutes: 60, amount: 12_000, title: '' });
    assert.equal((await call('POST', '/api/sessions', { ...hour, payment: { cash: 1 } }, operator)).data.code, 'PAYMENT_MISMATCH');
    assert.equal((await call('POST', '/api/sessions', { ...hour, purchase: { mode: 'time', minutes: 0 } }, operator)).data.code, 'VALIDATION');
    const s = await ok('POST', '/api/sessions', hour, operator);
    assert.equal(sims[0].locked, false);
    assert.deepEqual(await ok('POST', '/api/quote', { sessionId: s.id, purchase: { mode: 'package', packageId: pkg.id } }, operator), { minutes: 180, amount: 25_000, title: '3 часа' });
    const ext = await ok('POST', `/api/sessions/${s.id}/extend`, { purchase: { mode: 'package', packageId: pkg.id }, payment: { card: 25_000 } }, operator);
    assert.deepEqual([ext.plannedMinutes, ext.paid], [240, 37_000]);

    // Пауза, продолжение, пересадка, сообщение
    clock.t += 30 * MIN;
    assert.equal((await ok('POST', `/api/sessions/${s.id}/pause`, undefined, operator)).status, 'paused');
    assert.equal(sims[0].locked, true);
    assert.equal((await ok('POST', `/api/sessions/${s.id}/resume`, undefined, operator)).status, 'active');
    assert.equal((await call('POST', `/api/sessions/${s.id}/move`, { toPcId: ids[2] }, operator)).data.code, 'WRONG_ZONE');
    assert.equal((await ok('POST', `/api/sessions/${s.id}/move`, { toPcId: ids[1] }, operator)).pcName, 'ПК 2');
    assert.deepEqual(await ok('POST', `/api/pcs/${ids[1]}/message`, { text: 'Привет' }, operator), { delivered: true });
    assert.deepEqual(sims[1].messages, ['Привет']);

    // Гость без лимита в VIP: оплата при завершении
    const u = await ok('POST', '/api/sessions', { pcId: ids[2] }, operator);
    clock.t += 30 * MIN;
    view = await ok('GET', '/api/hall', undefined, operator);
    assert.deepEqual(view.pcs.map((p: any) => [p.name, p.status, p.session?.guestName ?? null]), [['ПК 1', 'free', null], ['ПК 2', 'busy', 'Азиз'], ['VIP 1', 'busy', '']]);
    assert.deepEqual(await ok('GET', `/api/sessions/${u.id}/stop`, undefined, operator), { charge: 10_000, refund: 0, toPay: 10_000, playedMinutes: 30 });
    await ok('POST', `/api/sessions/${u.id}/stop`, { payment: { card: 10_000 } }, operator);

    // Первый гость ушёл через час из четырёх: возврат наличными, сколько есть, остальное картой
    assert.deepEqual(await ok('GET', `/api/sessions/${s.id}/stop`, undefined, operator), { charge: 12_000, refund: 25_000, toPay: 0, playedMinutes: 60 });
    const stopped = await ok('POST', `/api/sessions/${s.id}/stop`, { refundTo: 'cash' }, operator);
    assert.deepEqual([stopped.charge, stopped.refund, stopped.cash, stopped.card], [12_000, 25_000, 0, 12_000]);

    // Касса смены: продажи и возвраты по способам; сдача с расхождением
    const closedList = await ok('GET', '/api/sessions?shift=current', undefined, operator);
    assert.deepEqual(closedList.map((x: any) => x.charge).sort(), [10_000, 12_000]);
    const report = await ok('POST', '/api/shift/close', { cashCounted: 99_000, note: 'не хватает тысячи' }, operator);
    assert.deepEqual([report.cash, report.card], [{ sales: 12_000, refunds: 12_000, net: 0 }, { sales: 35_000, refunds: 13_000, net: 22_000 }]);
    assert.deepEqual([report.cashExpected, report.discrepancy, report.sessionsStarted, report.status], [100_000, -1_000, 2, 'closed']);
    assert.equal((await ok('GET', '/api/hall', undefined, operator)).shift, null);
    assert.equal((await ok('GET', '/api/shifts', undefined, operator))[0].note, 'не хватает тысячи');
    const journal = await ok('GET', '/api/journal', undefined, operator);
    assert.deepEqual(journal.slice(0, 2).map((x: any) => x.kind), ['shift.close', 'session.stop']);
    assert.equal(journal.find((x: any) => x.kind === 'session.stop').operator, 'Дильшод');
  });

  test('гости с балансом: аккаунт, пополнение, время с баланса, выдача остатка', async () => {
    await ok('POST', '/api/shift/open', { cashStart: 0 }, operator);
    assert.equal((await call('GET', '/api/guests', undefined, '')).status, 401);
    const g = await ok('POST', '/api/guests', { name: 'Азиз', phone: '+998 90 123 00 01', login: 'Aziz', pin: '1234' }, operator);
    assert.deepEqual([g.name, g.phone, g.login, g.hasPin, g.balance], ['Азиз', '+998901230001', 'aziz', true, 0]);
    assert.ok(!JSON.stringify(g).includes('1234') && !('pin_hash' in g));
    assert.equal((await call('POST', '/api/guests', { name: 'Двойник', login: 'aziz' }, operator)).data.code, 'DUPLICATE');
    assert.equal((await call('POST', '/api/guests', { name: '' }, operator)).data.code, 'VALIDATION');

    assert.equal((await ok('POST', `/api/guests/${g.id}/topup`, { payment: { cash: 20_000 } }, operator)).balance, 20_000);
    assert.equal((await call('POST', `/api/guests/${g.id}/topup`, { payment: {} }, operator)).data.code, 'VALIDATION');
    assert.equal((await call('POST', `/api/guests/${g.id}/payout`, { amount: 50_000, method: 'cash' }, operator)).data.code, 'NO_BALANCE');
    const found = await ok('GET', `/api/guests?q=${encodeURIComponent('ази')}`, undefined, operator);
    assert.deepEqual([found.guests.map((x: any) => x.name), found.total], [['Азиз'], 20_000]);

    // Час с баланса; ушёл через полчаса — несыгранное вернулось на баланс
    const pc = (await ok('GET', '/api/hall', undefined, operator)).pcs[0];
    const start = { pcId: pc.id, guestId: g.id, purchase: { mode: 'time', minutes: 60 }, payment: { balance: 12_000 } };
    assert.equal((await call('POST', '/api/sessions', { ...start, payment: { balance: 30_000 } }, operator)).data.code, 'NO_BALANCE');
    const s = await ok('POST', '/api/sessions', start, operator);
    assert.deepEqual([s.guestName, s.guestId, s.balance, s.cash], ['Азиз', g.id, 12_000, 0]);
    let card = await ok('GET', `/api/guests/${g.id}`, undefined, operator);
    assert.deepEqual([card.guest.balance, card.session.pcName, card.ops.map((o: any) => o.kind)], [8_000, pc.name, ['spend', 'topup']]);
    clock.t += 30 * MIN;
    const done = await ok('POST', `/api/sessions/${s.id}/stop`, { refundTo: 'balance' }, operator);
    assert.deepEqual([done.charge, done.refund, done.balance], [6_000, 6_000, 6_000]);
    assert.equal((await ok('POST', `/api/guests/${g.id}/payout`, { amount: 4_000, method: 'cash' }, operator)).balance, 10_000);

    const shift = (await ok('GET', '/api/hall', undefined, operator)).shift;
    assert.deepEqual([shift.topups, shift.payouts, shift.fromBalance, shift.cashExpected], [20_000, 4_000, 6_000, 16_000]);

    // ПИН убрали, аккаунт закрыли — всё это видно в журнале
    assert.equal((await ok('PUT', `/api/guests/${g.id}`, { pin: null }, operator)).hasPin, false);
    assert.equal((await ok('PUT', `/api/guests/${g.id}`, { active: false }, operator)).active, false);
    assert.equal((await call('POST', `/api/guests/${g.id}/topup`, { payment: { cash: 1_000 } }, operator)).data.code, 'GUEST_OFF');
    card = await ok('GET', `/api/guests/${g.id}`, undefined, operator);
    assert.equal(card.session, null);
    const kinds = (await ok('GET', '/api/journal', undefined, operator)).map((e: any) => e.kind);
    for (const k of ['guest.add', 'guest.topup', 'guest.payout', 'guest.access']) assert.ok(kinds.includes(k), k);
    assert.equal((await call('GET', '/api/guests/999999', undefined, operator)).status, 404);
    // Правила бонуса меняет только администратор; кассир их видит и бонус сам не вводит
    assert.equal((await call('PUT', '/api/bonus', { tiers: [{ from: 10_000, percent: 10 }] }, operator)).data.code, 'FORBIDDEN');
    assert.equal((await call('PUT', '/api/bonus', { tiers: [{ from: 10_000, percent: 0 }] })).data.code, 'VALIDATION');
    assert.deepEqual(await ok('PUT', '/api/bonus', { tiers: [{ from: 10_000, percent: 10 }] }), { tiers: [{ from: 10_000, percent: 10 }] });
    assert.deepEqual((await ok('GET', '/api/hall', undefined, operator)).bonusTiers, [{ from: 10_000, percent: 10 }]);
    const g2 = await ok('POST', '/api/guests', { name: 'Бек' }, operator);
    const withBonus = await ok('POST', `/api/guests/${g2.id}/topup`, { payment: { card: 20_000 } }, operator);
    assert.deepEqual([withBonus.balance, withBonus.bonus], [22_000, 2_000]);
    assert.equal((await call('POST', `/api/guests/${g2.id}/payout`, { amount: 21_000, method: 'card' }, operator)).data.code, 'NO_BALANCE');
    assert.equal((await ok('POST', `/api/guests/${g2.id}/payout`, { amount: 20_000, method: 'card' }, operator)).balance, 0, 'вместе с деньгами сгорает и бонус');
    assert.equal((await ok('GET', '/api/hall', undefined, operator)).shift.bonuses, 2_000);
    await ok('PUT', '/api/bonus', { tiers: [] });
    await ok('POST', '/api/shift/close', { cashCounted: 16_000 }, operator);
  });

  test('компьютеры: новый код, обслуживание, удаление; чужой адрес', async () => {
    const pc = await ok('POST', '/api/pcs', { name: 'ПК 9', zone: 'Общий' });
    const code = await ok('POST', `/api/pcs/${pc.id}/code`);
    assert.notEqual(code.code, undefined);
    await ok('PUT', `/api/pcs/${pc.id}`, { name: 'ПК 10', zone: 'Общий' });
    await ok('POST', `/api/pcs/${pc.id}/service`, { on: true }, operator);
    assert.equal((await ok('GET', '/api/hall')).pcs.find((p: any) => p.id === pc.id).status, 'service');
    assert.deepEqual(await ok('POST', `/api/pcs/${pc.id}/power`, { action: 'reboot' }, operator), { delivered: false });
    await ok('DELETE', `/api/pcs/${pc.id}`);
    assert.equal((await ok('GET', '/api/hall')).pcs.some((p: any) => p.id === pc.id), false);
    assert.equal((await call('DELETE', `/api/pcs/${pc.id}`)).status, 404);
    assert.equal((await call('GET', '/api/nothing')).status, 404);
    assert.equal((await call('POST', '/api/sessions/abc/stop')).status, 404);
    // Адреса кассы в сети клуба — администратору; кассиру они ни к чему
    const net = await ok('GET', '/api/network');
    assert.ok(net.port > 0 && Array.isArray(net.addresses) && Array.isArray(net.adapters));
    assert.equal(net.wifiAllowed, false, 'Wi-Fi компьютерам по умолчанию выключен');
    assert.equal((await ok('PUT', '/api/network', { wifiAllowed: true })).wifiAllowed, true);
    assert.equal((await ok('PUT', '/api/network', { wifiAllowed: false })).wifiAllowed, false);
    assert.equal((await call('GET', '/api/network', undefined, operator)).data.code, 'FORBIDDEN');
    assert.equal((await call('PUT', '/api/network', { wifiAllowed: true }, operator)).data.code, 'FORBIDDEN');
    // Очистка после гостя: выход из игровых аккаунтов — по умолчанию да; меняет только администратор
    assert.deepEqual(await ok('GET', '/api/cleanup'), { accounts: true, apps: true });
    assert.deepEqual(await ok('PUT', '/api/cleanup', { accounts: false }), { accounts: false, apps: true });
    assert.deepEqual(await ok('PUT', '/api/cleanup', { apps: false }), { accounts: false, apps: false });
    assert.equal((await call('PUT', '/api/cleanup', { accounts: true }, operator)).data.code, 'FORBIDDEN');
    assert.deepEqual(await ok('PUT', '/api/cleanup', { accounts: true, apps: true }), { accounts: true, apps: true });
    // Снимки экрана: по умолчанию выключены, включает администратор; кассиру без включения — понятный отказ
    assert.deepEqual(await ok('GET', '/api/screenshots'), { enabled: false });
    assert.equal((await ok('GET', '/api/hall')).screenshots, false);
    assert.equal((await call('PUT', '/api/screenshots', { enabled: true }, operator)).data.code, 'FORBIDDEN');
    const pcs = (await ok('GET', '/api/hall')).pcs;
    if (pcs.length > 0) assert.equal((await call('POST', `/api/pcs/${pcs[0].id}/screenshot`, undefined, operator)).data.code, 'SHOTS_OFF');
    // Звук выключают у идущей сессии; громкость — только 0–100
    const freePc = pcs.find((p: any) => !p.session);
    if (freePc) assert.equal((await call('POST', `/api/pcs/${freePc.id}/sound`, { muted: true }, operator)).data.code, 'NO_SESSION');
    if (pcs.length > 0) assert.equal((await call('POST', `/api/pcs/${pcs[0].id}/volume`, { level: 150 }, operator)).status, 400);
    assert.deepEqual(await ok('PUT', '/api/screenshots', { enabled: true }), { enabled: true });
    assert.equal((await ok('GET', '/api/hall')).screenshots, true);
    assert.deepEqual(await ok('PUT', '/api/screenshots', { enabled: false }), { enabled: false });
    // Список игр ведёт администратор; кассиру — нет
    const game = await ok('POST', '/api/games', { name: 'Counter-Strike 2', category: 'Шутеры', kind: 'steam', launch: '730' });
    assert.equal((await call('POST', '/api/games', { name: 'Dota 2', kind: 'steam', launch: '570' }, operator)).data.code, 'FORBIDDEN');
    assert.equal((await call('POST', '/api/games', { name: 'Плохая', kind: 'exe', launch: 'game.exe' })).data.code, 'VALIDATION');
    assert.equal((await ok('GET', '/api/games')).games[0].name, 'Counter-Strike 2');
    // Запуск только из списка: по умолчанию выключен, включает администратор
    assert.deepEqual(await ok('GET', '/api/apps-control'), { allowOnly: false, allowedApps: [], blocked: [] });
    assert.equal((await call('PUT', '/api/apps-control', { allowOnly: true }, operator)).data.code, 'FORBIDDEN');
    assert.equal((await ok('PUT', '/api/apps-control', { allowOnly: true, allowedApps: ['C:\\Program Files\\Discord'] })).allowedApps[0], 'C:\\Program Files\\Discord');
    assert.equal((await ok('PUT', '/api/apps-control', { allowOnly: false })).allowOnly, false);
    await ok('POST', `/api/games/${game.id}/remove`);
    assert.equal((await ok('GET', '/api/games')).games.length, 0);
    assert.equal(typeof (await ok('GET', '/api/hall')).tzOffsetMin, 'number');
    // Связь с сайтом в этой кассе не включена: экран это видит, подключение не принимается
    assert.deepEqual(await ok('GET', '/api/cloud', undefined, operator), { enabled: false });
    assert.equal((await ok('GET', '/api/hall')).cloud, null);
    assert.equal((await call('POST', '/api/cloud/pair', { code: '123456' })).data.code, 'NO_CLOUD');
    assert.equal((await call('POST', '/api/cloud/pair', { code: '123456' }, operator)).data.code, 'FORBIDDEN');
    assert.equal((await call('POST', '/api/cloud/unlink', undefined, operator)).data.code, 'FORBIDDEN');
    // Загрузка списка компьютеров: предпросмотр, потом загрузка; кассиру нельзя
    const list = 'ПК 21;VIP-1;AA:BB:CC:DD:EE:21\nПК 22;VIP-2';
    assert.equal((await call('POST', '/api/pcs/import', { text: list }, operator)).data.code, 'FORBIDDEN');
    const prev = await ok('POST', '/api/pcs/import', { text: list, dryRun: true });
    assert.deepEqual([prev.added, prev.updated, prev.problems], [2, 0, 0]);
    assert.equal((await ok('GET', '/api/hall')).pcs.some((p: any) => p.name === 'ПК 21'), false);
    assert.equal((await call('POST', '/api/pcs/import', { text: 'ПК 23\nПК 23' })).data.code, 'VALIDATION');
    await ok('POST', '/api/pcs/import', { text: list });
    const imported = (await ok('GET', '/api/hall')).pcs.find((p: any) => p.name === 'ПК 21');
    assert.deepEqual([imported.zone, imported.mac], ['VIP-1', 'AA:BB:CC:DD:EE:21']);
    // Общий тариф не удаляется, тариф зоны — можно
    assert.equal((await call('POST', '/api/tariffs/remove', { zone: '' })).status, 400);
    assert.deepEqual((await ok('POST', '/api/tariffs/remove', { zone: 'VIP' })).map((t: any) => t.zone), ['']);
  });

  test('права кассира: выручка скрыта, штраф и бесплатное время — с правом, всё в журнале', async () => {
    // По умолчанию: выручки нет, выдача остатка есть, бесплатного времени и штрафов нет
    await ok('PUT', '/api/rights', { revenue: false, payout: true, free: false, fine: false, credit: false, collect: false });
    assert.deepEqual(await ok('GET', '/api/rights', undefined, operator), { revenue: false, payout: true, free: false, fine: false, credit: false, collect: false });
    assert.equal((await call('PUT', '/api/rights', { free: true }, operator)).data.code, 'FORBIDDEN');
    assert.deepEqual((await ok('GET', '/api/me', undefined, operator)).rights, { revenue: false, payout: true, free: false, fine: false, credit: false, collect: false });
    assert.equal((await ok('GET', '/api/me')).rights.fine, true, 'администратору можно всё');
    // Смена идёт; свободное ПК и сессия
    if (!(await ok('GET', '/api/hall')).shift) await ok('POST', '/api/shift/open', { cashStart: 0 });
    const hall = await ok('GET', '/api/hall');
    const free = hall.pcs.find((p: any) => p.status === 'free');
    const s = await ok('POST', '/api/sessions', { pcId: free.id, guestName: 'Штрафной', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } });
    // Администратор видит деньги смены, кассир — нет (а сдать смену может вслепую)
    const admin = (await ok('GET', '/api/hall')).shift;
    const blind = (await ok('GET', '/api/hall', undefined, operator)).shift;
    assert.ok(admin.cash.net + admin.card.net > 0, 'у администратора выручка есть');
    assert.deepEqual([blind.moneyHidden, blind.cash.net, blind.card.net, blind.cashExpected, blind.discrepancy], [true, 0, 0, 0, null]);
    assert.equal((await ok('GET', '/api/guests', undefined, operator)).total, null);
    assert.equal(typeof (await ok('GET', '/api/guests')).total, 'number');
    const left = (x: any) => Math.round((x.endsAt - clock.t) / 60_000);
    assert.equal(left(s), 60);
    assert.equal((await call('POST', `/api/sessions/${s.id}/adjust`, { minutes: 10, reason: 'Сбой' }, operator)).data.code, 'FORBIDDEN');
    assert.equal((await call('POST', `/api/sessions/${s.id}/adjust`, { minutes: -10, reason: 'Нарушил правила' }, operator)).data.code, 'FORBIDDEN');
    // Право на бесплатное время — штрафовать по-прежнему нельзя
    await ok('PUT', '/api/rights', { free: true });
    assert.equal(left(await ok('POST', `/api/sessions/${s.id}/adjust`, { minutes: 10, reason: 'Сбой интернета' }, operator)), 70);
    assert.equal((await call('POST', `/api/sessions/${s.id}/adjust`, { minutes: -10, reason: 'Нарушил правила' }, operator)).data.code, 'FORBIDDEN');
    // Причина обязательна, лишнее не снять
    assert.equal((await call('POST', `/api/sessions/${s.id}/adjust`, { minutes: 5, reason: '  ' }, operator)).data.code, 'VALIDATION');
    assert.equal((await call('POST', `/api/sessions/${s.id}/adjust`, { minutes: -200, reason: 'Много' })).data.code, 'VALIDATION');
    // Администратор штрафует сам
    assert.equal(left(await ok('POST', `/api/sessions/${s.id}/adjust`, { minutes: -20, reason: 'Драка' })), 50);
    // Деньги не двигались, а в журнале — кто, сколько и почему
    const journal = (await ok('GET', '/api/journal')).filter((e: any) => e.kind === 'session.free' || e.kind === 'session.fine');
    assert.deepEqual(journal.map((e: any) => [e.kind, e.data.minutes, e.data.reason]), [['session.fine', -20, 'Драка'], ['session.free', 10, 'Сбой интернета']]);
    await ok('POST', `/api/sessions/${s.id}/stop`, { refundTo: 'cash' });
    // Кассир без права на выдачу остатка
    await ok('PUT', '/api/rights', { payout: false });
    const g = await ok('POST', '/api/guests', { name: 'Выдача', login: 'vydacha', pin: '1234' });
    await ok('POST', `/api/guests/${g.id}/topup`, { payment: { cash: 20_000 } });
    assert.equal((await call('POST', `/api/guests/${g.id}/payout`, { amount: 5_000, method: 'cash' }, operator)).data.code, 'FORBIDDEN');
    await ok('POST', `/api/guests/${g.id}/payout`, { amount: 5_000, method: 'cash' });
    // Инкассация: кассиру — только с правом, больше чем есть в кассе не забрать; выручка та же, в кассе меньше
    assert.equal((await call('POST', '/api/shift/collect', { amount: 5_000 }, operator)).data.code, 'FORBIDDEN');
    const was = (await ok('GET', '/api/hall')).shift;
    const tooMuch = (await call('POST', '/api/shift/collect', { amount: was.cashExpected + 1 })).data;
    assert.equal(tooMuch.code, 'NOT_ENOUGH_CASH');
    const now = await ok('POST', '/api/shift/collect', { amount: 5_000, note: 'владельцу' });
    assert.deepEqual([now.collected, now.cashExpected, now.cash.net], [5_000, was.cashExpected - 5_000, was.cash.net]);
    await ok('PUT', '/api/rights', { collect: true });
    const hidden = (await call('POST', '/api/shift/collect', { amount: 900_000_000 }, operator)).data;
    assert.equal(hidden.code, 'NOT_ENOUGH_CASH');
    assert.doesNotMatch(hidden.error, /\d/, 'кассиру без права на выручку сумма кассы не называется');
    const blindShift = await ok('POST', '/api/shift/collect', { amount: 1_000 }, operator);
    assert.deepEqual([blindShift.moneyHidden, blindShift.collected, blindShift.collections], [true, 0, []]);
    const out = (await ok('GET', '/api/journal')).filter((e: any) => e.kind === 'shift.collect');
    assert.deepEqual(out.map((e: any) => [e.data.amount, e.data.note]), [[1_000, ''], [5_000, 'владельцу']]);
    // Отчёт для печати: в нём вся выручка — кассиру без права нельзя
    assert.equal((await call('GET', `/api/shifts/${was.id}/report`, undefined, operator)).data.code, 'FORBIDDEN');
    const x = await ok('GET', `/api/shifts/${was.id}/report`);
    assert.deepEqual([x.kind, x.shift.collected], ['X', 6_000]);
    assert.equal((await call('GET', '/api/shifts/9999/report')).data.code, 'NOT_FOUND');
    // История связи видна и кассиру; непонятный период — неделя
    assert.deepEqual(Object.keys(await ok('GET', '/api/links?days=oops', undefined, operator)).sort(), ['from', 'items', 'together', 'worst']);
    // Вернуть выручку кассиру
    assert.equal((await ok('PUT', '/api/rights', { revenue: true, payout: true })).revenue, true);
    assert.equal((await ok('GET', '/api/hall', undefined, operator)).shift.moneyHidden, undefined);
  });
});
