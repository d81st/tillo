import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';
import { CLOSE } from './protocol.js';
import { SimPc } from './sim.js';

/**
 * Зал целиком: сервер зала, настоящая связь по WebSocket и имитаторы компьютеров.
 * Часы подставные — время «проматывается» мгновенно.
 */

const TZ = 300;
const MIN = 60_000;
const at = (hhmm: string, day = 0): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return Date.UTC(2026, 10, 16 + day, h, m) - TZ * MIN;
};

interface Env {
  db: Db;
  hall: Hall;
  hub: AgentHub;
  url: string;
  clock: { t: number };
  /** Компьютер зала с подключённым имитатором */
  pc: (name: string, zone?: string) => Promise<{ id: number; sim: SimPc }>;
  sim: () => SimPc;
  close: () => Promise<void>;
}

const open: Env[] = [];

async function setup(path = ':memory:', start = at('12:00'), opts: import('./hall.js').HallOptions = {}): Promise<Env> {
  const clock = { t: start };
  const db = new Db(path);
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: TZ, ...opts });
  // Продажа времени идёт через кассу смены — в проверках смена открыта заранее
  if (!hall.currentShift()) hall.openShift({ cashStart: 0, operator: 'Проверка' });
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 500 });
  const port = await hub.listen(0, '127.0.0.1');
  const url = `ws://127.0.0.1:${port}/agent`;
  const sims: SimPc[] = [];
  const sim = () => {
    const s = new SimPc(url, { now: () => clock.t, statusMs: 60_000 });
    sims.push(s);
    return s;
  };
  const env: Env = {
    db,
    hall,
    hub,
    url,
    clock,
    sim,
    pc: async (name, zone = '') => {
      const { id, code } = hall.addPc({ name, zone });
      const s = sim();
      await s.pair(code);
      return { id, sim: s };
    },
    close: async () => {
      for (const s of sims) s.close();
      await hub.close();
      db.close();
    },
  };
  open.push(env);
  return env;
}

const code = async (fn: () => unknown): Promise<string> => {
  try {
    await fn();
  } catch (err) {
    if (err instanceof HallError) return err.code;
    throw err;
  }
  return 'OK';
};

describe('зал', () => {
  after(async () => {
    for (const e of open) await e.close().catch(() => {});
  });

  test('перебор кода подключения: поток неверных кодов закрывает приём кодов для всех на несколько минут', async () => {
    const e = await setup();
    const { code: pairCode } = e.hall.addPc({ name: 'ПК перебор', zone: 'Общий' });
    // Перебор с переподключением: после пяти попыток соединение закрывают, но общий счётчик неверных кодов растёт
    for (let c = 0; c < 3; c++) {
      const stranger = e.sim();
      await assert.rejects(stranger.pair('000000'), /BAD_CODE/);
      for (let i = 0; i < 4; i++) stranger.sendRaw(JSON.stringify({ t: 'pair', code: '000000' }));
      await stranger.until(() => stranger.closeCode !== null);
    }
    // Пятнадцать неверных — приём закрыт; даже верный код сейчас не принимается (программа показывает сообщение «приём кодов закрыт»)
    const locked = e.sim();
    await assert.rejects(locked.pair(pairCode), /BAD_CODE/);
    assert.equal(e.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM pcs WHERE key_hash IS NOT NULL")?.n, 0, 'ключ не выдан');
    assert.ok(e.db.get("SELECT 1 FROM events WHERE kind = 'pc.pair_flood'"), 'перебор записан в журнал кассы');
    // Через пять минут приём снова открыт — настоящий код (он живёт десять минут) подходит
    e.clock.t += 5 * MIN + 1000;
    const pc = e.sim();
    await pc.pair(pairCode);
    assert.equal(pc.name, 'ПК перебор');
  });

  test('подключение компьютера: код одноразовый, ключ постоянный, неверные коды закрывают соединение', async () => {
    const e = await setup();
    const { id, code: pairCode, expiresAt } = e.hall.addPc({ name: 'ПК 1', zone: 'Общий' });
    assert.match(pairCode, /^\d{6}$/);
    assert.equal(expiresAt, e.clock.t + 10 * MIN);
    assert.equal(await code(() => e.hall.addPc({ name: 'ПК 1' })), 'DUPLICATE');
    assert.deepEqual(e.hall.snapshot().map((p) => [p.name, p.paired, p.status]), [['ПК 1', false, 'offline']]);

    // Неверный код — отказ; после пяти попыток соединение закрывается (шесть цифр не перебрать)
    const stranger = e.sim();
    await assert.rejects(stranger.pair('000000'), /BAD_CODE/);
    for (let i = 0; i < 4; i++) stranger.sendRaw(JSON.stringify({ t: 'pair', code: '000000' }));
    await stranger.until(() => stranger.closeCode !== null);
    assert.equal(stranger.closeCode, CLOSE.REJECTED);

    const pc = e.sim();
    await pc.pair(pairCode);
    assert.equal(pc.name, 'ПК 1');
    assert.ok(pc.key && pc.key.length > 30);
    assert.equal(pc.state?.locked, true);
    assert.deepEqual(e.hall.snapshot().map((p) => [p.paired, p.online, p.status]), [[true, true, 'free']]);
    // В базе — только хеш ключа
    assert.equal(e.db.get('SELECT 1 FROM pcs WHERE key_hash = ?', pc.key), undefined);

    // Код второй раз не работает
    await assert.rejects(e.sim().pair(pairCode), /BAD_CODE/);
    // Устаревший код — тоже
    const again = e.hall.newPairCode(id);
    e.clock.t += 11 * MIN;
    await assert.rejects(e.sim().pair(again.code), /BAD_CODE/);

    // Перезапуск программы: вход по ключу; старое соединение того же ПК закрывается
    const restarted = e.sim();
    await restarted.connect(pc.key);
    await pc.until(() => pc.closeCode !== null);
    assert.equal(pc.closeCode, CLOSE.REPLACED);
    assert.equal(e.hub.isOnline(id), true);

    // Новый код и новый ключ: прежний ключ больше не действует
    const fresh = e.sim();
    await fresh.pair(e.hall.newPairCode(id).code);
    await assert.rejects(e.sim().connect(pc.key), /BAD_KEY/);

    // Убрали компьютер из зала — соединение рвётся, ключ не действует
    e.hall.removePc(id);
    await fresh.until(() => fresh.closeCode !== null);
    assert.equal(fresh.closeCode, CLOSE.REVOKED);
    await assert.rejects(e.sim().connect(fresh.key), /BAD_KEY/);
    assert.equal(e.hall.snapshot().length, 0);
  });

  test('старт только после подтверждения компьютера: молчит, отказал, не на связи — сессии и денег нет', async () => {
    const e = await setup();
    assert.equal(await code(() => e.hall.startSession({ pcId: 999 })), 'PC_NOT_FOUND');
    const { id, sim } = await e.pc('ПК 1');
    const hour = { pcId: id, purchase: { mode: 'time' as const, minutes: 60 }, payment: { cash: 12_000 } };
    assert.equal(await code(() => e.hall.startSession(hour)), 'NO_TARIFF');
    e.hall.setTariff({ hourlyRate: 12_000 });

    assert.equal(await code(() => e.hall.startSession({ ...hour, payment: { cash: 10_000 } })), 'PAYMENT_MISMATCH');
    assert.equal(await code(() => e.hall.startSession({ pcId: id, payment: { cash: 1 } })), 'PAYMENT_MISMATCH');

    sim.ackMode = 'silent';
    assert.equal(await code(() => e.hall.startSession(hour)), 'PC_NO_ANSWER');
    sim.ackMode = 'refuse';
    assert.equal(await code(() => e.hall.startSession(hour)), 'PC_NO_ANSWER');
    assert.equal(e.hall.snapshot()[0].status, 'free');
    assert.equal(Number(e.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM sessions WHERE status <> 'cancelled'`)!.n), 0);
    assert.equal(sim.locked, true);

    sim.close();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await code(() => e.hall.startSession(hour)), 'PC_OFFLINE');

    // Компьютер вернулся и отвечает — время пошло
    sim.ackMode = 'ok';
    await sim.connect();
    const s = await e.hall.startSession({ ...hour, guestName: 'Азиз', operator: 'Админ' });
    assert.deepEqual([s.status, s.mode, s.paid, s.cash, s.plannedMinutes, s.endsAt], ['active', 'time', 12_000, 12_000, 60, e.clock.t + 60 * MIN]);
    assert.equal(sim.locked, false);
    assert.deepEqual([sim.state?.session?.guest, sim.state?.session?.endsAt, sim.state?.session?.id], ['Азиз', s.endsAt, s.extId]);
    assert.equal(await code(() => e.hall.startSession(hour)), 'PC_BUSY');
    assert.deepEqual(e.hall.snapshot().map((p) => [p.status, p.session?.remainingMs]), [['busy', 60 * MIN]]);
  });

  test('время идёт: продление, пауза и продолжение, окончание блокирует компьютер', async () => {
    const e = await setup();
    e.hall.setTariff({ hourlyRate: 12_000 });
    const { id, sim } = await e.pc('ПК 1');
    const s = await e.hall.startSession({ pcId: id, purchase: { mode: 'time', minutes: 30 }, payment: { card: 6_000 } });
    const end0 = s.endsAt!;

    // Через 10 минут продлили на 30: конец сдвинулся, деньги сложились
    e.clock.t += 10 * MIN;
    assert.equal(await code(() => e.hall.extendSession(s.id, { purchase: { mode: 'time', minutes: 30 }, payment: { cash: 1 } })), 'PAYMENT_MISMATCH');
    const ext = await e.hall.extendSession(s.id, { purchase: { mode: 'time', minutes: 30 }, payment: { cash: 6_000 } });
    assert.deepEqual([ext.endsAt, ext.plannedMinutes, ext.paid, ext.cash, ext.card], [end0 + 30 * MIN, 60, 12_000, 6_000, 6_000]);
    assert.equal(sim.state?.session?.endsAt, end0 + 30 * MIN);

    // Пауза на 15 минут: экран закрыт, остаток стоит, конец сдвигается на длину паузы
    const p = await e.hall.pauseSession(s.id);
    assert.deepEqual([p.status, p.remainingMs], ['paused', 50 * MIN]);
    assert.deepEqual([sim.locked, sim.state?.session?.paused, sim.state?.session?.remainingMs, sim.state?.session?.endsAt], [true, true, 50 * MIN, null]);
    e.clock.t += 15 * MIN;
    assert.equal(e.hall.session(s.id).remainingMs, 50 * MIN);
    assert.equal(e.hall.tick().length, 0, 'на паузе время не выходит');
    const r = await e.hall.resumeSession(s.id);
    assert.deepEqual([r.status, r.endsAt, r.remainingMs], ['active', end0 + 45 * MIN, 50 * MIN]);
    assert.equal(sim.locked, false);

    // За минуту до конца — ещё играет; время вышло — компьютер блокируется сам, касса закрывает сессию
    e.clock.t = r.endsAt! - MIN;
    assert.equal(e.hall.tick().length, 0);
    assert.equal(sim.locked, false);
    e.clock.t = r.endsAt! + 1_000;
    assert.equal(sim.locked, true, 'компьютер закрывается по своим часам, не дожидаясь кассы');
    const done = e.hall.tick();
    assert.deepEqual(done.map((x) => [x.status, x.charge, x.refund, x.playedMinutes, x.endedAt]), [['done', 12_000, 0, 60, r.endsAt]]);
    await sim.until(() => sim.state?.session === null);
    assert.deepEqual(e.hall.snapshot().map((x) => x.status), ['free']);
    assert.equal(await code(() => e.hall.pauseSession(s.id)), 'NOT_ACTIVE');
    assert.deepEqual(e.hall.events(3).map((x) => x.kind), ['session.expire', 'session.resume', 'session.pause']);
  });

  test('досрочный стоп возвращает разницу, сессия без лимита оплачивается при завершении', async () => {
    const e = await setup();
    e.hall.setTariff({ hourlyRate: 12_000 });
    const a = await e.pc('ПК 1');
    const b = await e.pc('ПК 2');

    // Купил час (половина наличными, половина картой), ушёл через 20 минут: 4 000, вернуть 8 000 — сначала наличными
    const s = await e.hall.startSession({ pcId: a.id, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 6_000, card: 6_000 } });
    e.clock.t += 20 * MIN;
    const stopped = await e.hall.stopSession(s.id, { refundTo: 'cash' });
    assert.deepEqual([stopped.status, stopped.charge, stopped.refund, stopped.cash, stopped.card, stopped.playedMinutes], ['done', 4_000, 8_000, 0, 4_000, 20]);
    assert.equal(stopped.cash + stopped.card + stopped.other, stopped.charge, 'деньги сессии равны её сумме');
    await a.sim.until(() => a.sim.state?.session === null);
    assert.equal(a.sim.locked, true);

    // Без лимита: играет, пока не остановят; пауза не оплачивается; деньги — при завершении
    const u = await e.hall.startSession({ pcId: b.id, guestName: 'Тимур' });
    assert.deepEqual([u.mode, u.endsAt, u.remainingMs, b.sim.state?.session?.endsAt], ['unlimited', null, null, null]);
    assert.equal(await code(() => e.hall.extendSession(u.id, { purchase: { mode: 'time', minutes: 30 }, payment: { cash: 6_000 } })), 'UNLIMITED');
    e.clock.t += 40 * MIN;
    await e.hall.pauseSession(u.id);
    e.clock.t += 30 * MIN;
    await e.hall.resumeSession(u.id);
    e.clock.t += 21 * MIN;
    assert.equal(e.hall.tick().length, 0, 'без лимита само не заканчивается');
    assert.equal(await code(() => e.hall.stopSession(u.id, { payment: { cash: 1 } })), 'PAYMENT_MISMATCH');
    const paid = await e.hall.stopSession(u.id, { payment: { cash: 10_000, card: 2_200 } });
    assert.deepEqual([paid.playedMinutes, paid.charge, paid.cash, paid.card, paid.refund], [61, 12_200, 10_000, 2_200, 0]);

    // Остановили на паузе: считается сыгранное до паузы
    const c = await e.hall.startSession({ pcId: a.id, purchase: { mode: 'time', minutes: 60 }, payment: { card: 12_000 } });
    e.clock.t += 10 * MIN;
    await e.hall.pauseSession(c.id);
    e.clock.t += 120 * MIN;
    const afterPause = await e.hall.stopSession(c.id);
    assert.deepEqual([afterPause.playedMinutes, afterPause.charge, afterPause.refund, afterPause.card], [10, 2_000, 10_000, 2_000]);
  });

  test('без лимита гость видит наигранное: касса присылает его сама, пока сумма растёт', async () => {
    const e = await setup();
    e.hall.setTariff({ hourlyRate: 12_000 });
    const a = await e.pc('ПК 1');
    const beat = () => (e.hub as unknown as { sendSpent(): void }).sendSpent();
    const s = await e.hall.startSession({ pcId: a.id, guestName: 'Тимур' });
    e.clock.t += 40 * MIN;
    beat();
    await a.sim.until(() => a.sim.state?.session?.spent?.sum === 8_000);
    assert.deepEqual(a.sim.state!.session!.spent, { minutes: 40, sum: 8_000 });
    assert.equal(e.hall.previewStop(s.id).charge, 8_000, 'гость видит ровно то, что возьмёт кассир');

    // На паузе сумма стоит и видна на закрытом экране
    await e.hall.pauseSession(s.id);
    e.clock.t += 30 * MIN;
    beat();
    assert.deepEqual(e.hall.stateFor(a.id).session!.spent, { minutes: 40, sum: 8_000 });
    await e.hall.resumeSession(s.id);

    // Компьютер подключился заново — сумма приходит сразу, вместе с состоянием
    e.clock.t += 5 * MIN;
    await a.sim.connect();
    assert.deepEqual(a.sim.state!.session!.spent, { minutes: 45, sum: 9_000 });
    await e.hall.stopSession(s.id, { payment: { cash: 9_000 } });

    // Купленное время: гость видит остаток, а не сумму
    await e.hall.startSession({ pcId: a.id, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } });
    assert.equal(a.sim.state!.session!.spent, null);
    assert.deepEqual(e.hall.spentNow(), []);
  });

  test('экран компьютера получает зону, цены зоны и пояс зала; правка цен доходит сразу', async () => {
    const e = await setup(':memory:', at('20:00'));
    e.hall.setTariff({ hourlyRate: 10_000, bands: [{ from: 23 * 60, to: 8 * 60, hourlyRate: 6_000 }] });
    e.hall.setTariff({ zone: 'VIP', hourlyRate: 20_000 });
    const vip = await e.pc('VIP 1', 'VIP');
    const gen = await e.pc('ПК 1', 'Общий');
    const st = (id: number) => e.hall.stateFor(id);
    assert.equal(st(vip.id).zone, 'VIP');
    assert.equal(st(vip.id).tzOffsetMin, TZ);
    assert.deepEqual(st(vip.id).prices, [{ title: '1 час', price: '20 000 сум' }]);
    assert.deepEqual(st(gen.id).prices, [
      { title: '1 час', price: '10 000 сум' },
      { title: '23:00–08:00', price: '6 000 сум/час' },
    ]);
    // Пакет только для VIP — виден на VIP-компьютере и не виден на общем
    e.hall.savePackage({ name: '3 часа', zone: 'VIP', minutes: 180, untilMinute: null, price: 45_000, saleFrom: null, saleTo: null });
    assert.deepEqual(st(vip.id).prices.at(-1), { title: '3 часа', price: '45 000 сум' });
    assert.equal(st(gen.id).prices.some((p) => p.title === '3 часа'), false);
    // Правка тарифа доходит до компьютера без ожидания следующей сессии
    e.hall.setTariff({ zone: 'VIP', hourlyRate: 25_000 });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(vip.sim.state?.prices[0].price, '25 000 сум');
  });

  test('«Позвать администратора»: гость жмёт на экране, в кассе горит компьютер, кассир отвечает «иду», надпись гаснет сама', async () => {
    const e = await setup(':memory:', at('20:00'));
    const pc = await e.pc('ПК 1');
    const wait = () => new Promise((r) => setTimeout(r, 100));
    assert.equal(e.hall.snapshot()[0].callAt, null);
    pc.sim.callAdmin();
    await wait();
    assert.equal(e.hall.snapshot()[0].callAt, at('20:00'));
    assert.equal(pc.sim.state?.call, 'wait', 'гость видит, что администратора позвали');
    // Повторное нажатие ничего не меняет (время вызова прежнее)
    e.clock.t += 5_000;
    pc.sim.callAdmin();
    await wait();
    assert.equal(e.hall.snapshot()[0].callAt, at('20:00'));
    assert.equal(e.hall.events(20).filter((x) => x.kind === 'pc.call').length, 1);
    // Кассир нажал «Иду»
    e.hall.ackCall(pc.id, 'Дильшод');
    await wait();
    assert.equal(e.hall.snapshot()[0].callAt, null);
    assert.equal(pc.sim.state?.call, 'coming');
    // Через 15 секунд «администратор идёт» гаснет
    e.clock.t += 16_000;
    e.hall.tick();
    await wait();
    assert.equal(pc.sim.state?.call, '');
    // Снова можно позвать
    pc.sim.callAdmin();
    await wait();
    assert.equal(pc.sim.state?.call, 'wait');
  });

  test('бронь: компьютеры и зона, пересечения, «Забронирован» на экране, чужих не пускают, своя бронь закрывается, неявка снимает бронь', async () => {
    const e = await setup(':memory:', at('20:00'));
    e.hall.setTariff({ hourlyRate: 12_000 });
    const pc1 = await e.pc('ПК 1', 'Общий');
    const pc2 = await e.pc('ПК 2', 'Общий');
    const pc3 = await e.pc('VIP 1', 'VIP');
    const wait = () => new Promise((r) => setTimeout(r, 100));
    const aziz = e.hall.guests.add({ name: 'Азиз', login: 'aziz', pin: '1234', phone: '+998901110001' });
    e.hall.topUpGuest(aziz.id, { payment: { cash: 24_000 }, operator: 'К' });
    const other = e.hall.guests.add({ name: 'Чужой', login: 'other', pin: '1234' });
    e.hall.topUpGuest(other.id, { payment: { cash: 24_000 }, operator: 'К' });
    const book = (o: { from: string; to: string; guestName?: string; guestId?: number; phone?: string; pcIds?: number[] }) =>
      e.hall.createBooking({ pcIds: [pc1.id], guestName: 'Гость', operator: 'Админ', ...o, from: at(o.from), to: at(o.to) });
    // Проверки: прошлое, слишком коротко, слишком длинно, без имени
    assert.equal(await code(() => book({ from: '19:00', to: '20:30' })), 'VALIDATION');
    assert.equal(await code(() => book({ from: '21:00', to: '21:10' })), 'VALIDATION');
    assert.equal(await code(() => book({ from: '21:00', to: '09:00', })), 'VALIDATION');
    assert.equal(await code(() => book({ from: '21:00', to: '22:00', guestName: '  ' })), 'VALIDATION');
    // Бронь ПК 1 с 20:40 до 22:00 на Азиза; пересекающаяся — отказ, соседняя встык — можно
    const b = book({ from: '20:40', to: '22:00', guestName: 'Азиз', guestId: aziz.id, phone: '+998 90 111-00-01' })[0];
    assert.equal(b.status, 'booked');
    assert.equal(await code(() => book({ from: '21:30', to: '23:00' })), 'BOOKED');
    assert.equal(book({ from: '22:00', to: '23:00', guestName: 'После' }).length, 1);
    // Зона: нужны 2 компьютера «Общий» на 21:00–22:00 — ПК 1 занят, свободен один; на 23:30 свободны оба
    assert.equal(await code(() => e.hall.createBooking({ zone: 'Общий', count: 2, from: at('21:00'), to: at('22:00'), guestName: 'Компания', operator: 'А' })), 'NO_PCS');
    const crew = e.hall.createBooking({ zone: 'Общий', count: 2, from: at('23:30'), to: at('01:00', 1), guestName: 'Компания', operator: 'А' });
    assert.deepEqual(crew.map((x) => x.pcName), ['ПК 1', 'ПК 2']);
    assert.deepEqual(e.hall.snapshot()[0].nextBooking && [e.hall.snapshot()[0].nextBooking!.guestName, e.hall.snapshot()[0].nextBooking!.from], ['Азиз', at('20:40')]);

    // До начала больше получаса: экран свободен, гостя можно посадить (на короткое время)
    assert.equal(e.hall.snapshot()[0].reservation, null);
    const quick = await e.hall.startSession({ pcId: pc1.id, guestName: 'Прохожий', purchase: { mode: 'time', minutes: 30 }, payment: { cash: 6_000 } });
    await e.hall.stopSession(quick.id, { refundTo: 'cash' });
    // Подошло время (20:15 — за 25 минут до начала): экран показывает «Забронирован», чужих не сажают
    e.clock.t = at('20:15');
    e.hall.tick();
    await wait();
    assert.deepEqual([pc1.sim.state?.reservation?.guest, pc1.sim.state?.reservation?.from], ['Азиз', at('20:40')]);
    assert.equal(pc2.sim.state?.reservation ?? null, null, 'у соседнего компьютера брони нет');
    const walkIn = { pcId: pc1.id, guestName: 'Прохожий', purchase: { mode: 'time', minutes: 30 } as const, payment: { cash: 6_000 } };
    await assert.rejects(e.hall.startSession(walkIn), (err: HallError) => err.code === 'RESERVED' && /Азиз/.test(err.message));
    assert.equal((await pc1.sim.login('other', '1234')).code, 'RESERVED', 'гость с другим аккаунтом не входит сам');
    assert.equal(e.hall.guests.get(other.id).balance, 24_000, 'деньги не тронуты');
    // Администратор подтвердил «всё равно посадить» — можно, бронь остаётся
    const forced = await e.hall.startSession({ ...walkIn, ignoreBooking: true });
    assert.equal(forced.status, 'active');
    await e.hall.stopSession(forced.id, { refundTo: 'cash' });
    assert.equal(e.hall.bookings.get(b.id).status, 'booked');
    // Свой гость входит сам — бронь закрывается, экран перестаёт показывать «Забронирован»
    assert.equal((await pc1.sim.login('aziz', '1234')).ok, true);
    assert.equal(e.hall.bookings.get(b.id).status, 'arrived');
    assert.equal(pc1.sim.state?.reservation, null);
    await e.hall.guestLogout(pc1.id);

    // Неявка: бронь ПК 2 на 20:30, ждём 15 минут (до 20:45) — снимается сама
    const late = e.hall.createBooking({ pcIds: [pc2.id], from: at('20:30'), to: at('21:30'), guestName: 'Опоздавший', operator: 'А' })[0];
    e.clock.t = at('20:20');
    e.hall.tick();
    await wait();
    const shown = pc2.sim.state?.reservation as { guest: string } | null | undefined;
    assert.equal(shown?.guest, 'Опоздавший');
    e.clock.t = at('20:46');
    e.hall.tick();
    await wait();
    assert.equal(e.hall.bookings.get(late.id).status, 'noshow');
    assert.equal(pc2.sim.state?.reservation, null);
    assert.equal((await e.hall.startSession({ pcId: pc2.id, guestName: 'Свободный', purchase: { mode: 'time', minutes: 30 }, payment: { cash: 6_000 } })).status, 'active');
    // Бронь «по номеру» садит именно того, на кого она; снять бронь можно, пришедшую — нет
    const third = e.hall.createBooking({ pcIds: [pc3.id], from: at('20:50'), to: at('22:00'), guestName: 'Вася', operator: 'А' })[0];
    e.clock.t = at('20:48');
    const arrived = await e.hall.startSession({ pcId: pc3.id, guestName: 'Вася', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, bookingId: third.id });
    assert.equal(arrived.status, 'active');
    assert.equal(e.hall.bookings.get(third.id).status, 'arrived');
    assert.equal(await code(() => e.hall.cancelBooking(third.id)), 'BOOKING_CLOSED');
    const cancelled = e.hall.cancelBooking(crew[0].id, 'Админ');
    assert.equal(cancelled.status, 'cancelled');
    // Список за период: снятые и неявки видны
    assert.deepEqual(e.hall.bookings.list(at('19:00'), at('02:00', 1)).map((x) => x.status).sort(), ['arrived', 'arrived', 'booked', 'booked', 'cancelled', 'noshow']);
    // Правила
    assert.equal(await code(() => e.hall.setBookingRules({ holdBeforeMin: -1 })), 'VALIDATION');
    assert.equal(e.hall.setBookingRules({ holdBeforeMin: 10, noShowMin: 5 }).noShowMin, 5);
  });

  test('включение по сети: выключенный ПК с MAC будится при продаже времени; без MAC или без ответа — отказ', async () => {
    const woken: string[] = [];
    let sim: SimPc | null = null;
    let key = '';
    const e = await setup(':memory:', at('12:00'), {
      wakeWaitMs: 800,
      // «Магический пакет» включает компьютер: имитатор подключается к кассе, как загрузившаяся Windows с программой ПК
      wake: async (mac) => {
        woken.push(mac);
        if (sim && key) void sim.connect(key);
      },
    });
    e.hall.setTariff({ hourlyRate: 12_000 });
    const pc = await e.pc('ПК 1');
    // Компьютер выключили: связь пропала
    pc.sim.close();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(e.hall.snapshot()[0].status, 'offline');
    const hour = { pcId: pc.id, guestName: 'Тимур', purchase: { mode: 'time', minutes: 60 } as const, payment: { cash: 12_000 } };
    // MAC не указан — будить нечем, прежний отказ
    assert.equal(await code(() => e.hall.startSession(hour)), 'PC_OFFLINE');
    assert.equal(await code(() => e.hall.wakePc(pc.id)), 'NO_MAC');
    assert.deepEqual(woken, []);
    // MAC указан, а компьютер так и не подключился — отказ с понятным текстом, пакет отправлен
    e.hall.renamePc(pc.id, { name: 'ПК 1', mac: 'aa-bb-cc-dd-ee-01' });
    await assert.rejects(e.hall.startSession(hour), (err: HallError) => err.code === 'PC_OFFLINE' && /включить по сети не получилось/.test(err.message));
    assert.deepEqual(woken, ['AA:BB:CC:DD:EE:01']);
    // Теперь компьютер «просыпается» на пакет: сессия стартует
    sim = e.sim();
    const claim = e.hall.newPairCode(pc.id);
    await sim.pair(claim.code);
    key = sim.key ?? '';
    sim.close();
    await new Promise((r) => setTimeout(r, 150));
    const started = await e.hall.startSession(hour);
    assert.equal(started.status, 'active');
    assert.equal(woken.length, 2);
    // Кнопка «Включить» без продажи
    assert.deepEqual(await e.hall.wakePc(pc.id, 'Админ'), { sent: true });
    assert.equal(woken.length, 3);
  });

  test('тарифы по зонам и времени суток, покупка на сумму и пакеты', async () => {
    const e = await setup(':memory:', at('22:30'));
    e.hall.setTariff({ hourlyRate: 10_000, bands: [{ from: 23 * 60, to: 8 * 60, hourlyRate: 6_000 }] });
    e.hall.setTariff({ zone: 'VIP', hourlyRate: 20_000 });
    assert.equal(await code(() => e.hall.setTariff({ hourlyRate: 1.5 })), 'VALIDATION');
    assert.equal(await code(() => e.hall.setTariff({ hourlyRate: 1, bands: [{ from: 5, to: 5, hourlyRate: 1 }] })), 'VALIDATION');
    const common = await e.pc('ПК 1', 'Общий');
    const vip = await e.pc('VIP 1', 'VIP');

    // Зона без своего тарифа берёт общий; час с 22:30 — полчаса дневных и полчаса ночных
    assert.deepEqual(e.hall.quote('Общий', { mode: 'time', minutes: 60 }), { minutes: 60, amount: 5_000 + 3_000, title: '' });
    assert.deepEqual(e.hall.quote('VIP', { mode: 'time', minutes: 60 }), { minutes: 60, amount: 20_000, title: '' });
    // На 8 000 в общем зале — тот же час; на 100 сум — ничего
    assert.equal(e.hall.quote('Общий', { mode: 'amount', amount: 8_000 }).minutes, 60);
    assert.equal(await code(() => e.hall.quote('VIP', { mode: 'amount', amount: 100 })), 'TOO_LITTLE');

    const night = e.hall.savePackage({ name: 'Ночь', zone: '', minutes: null, untilMinute: 8 * 60, price: 30_000, saleFrom: 22 * 60, saleTo: 2 * 60 });
    const three = e.hall.savePackage({ name: '3 часа VIP', zone: 'VIP', minutes: 180, untilMinute: null, price: 45_000, saleFrom: null, saleTo: null });
    const day = e.hall.savePackage({ name: 'Утро', zone: '', minutes: 120, untilMinute: null, price: 15_000, saleFrom: 8 * 60, saleTo: 12 * 60 });
    assert.equal(await code(() => e.hall.savePackage({ name: 'Кривой', zone: '', minutes: 60, untilMinute: 60, price: 1, saleFrom: null, saleTo: null })), 'VALIDATION');
    assert.equal(e.hall.listPackages().length, 3);
    assert.equal(await code(() => e.hall.quote('Общий', { mode: 'package', packageId: three })), 'WRONG_ZONE');
    assert.equal(await code(() => e.hall.quote('Общий', { mode: 'package', packageId: day })), 'NOT_ON_SALE');

    // Ночной пакет в 22:30 — до 08:00, девять с половиной часов
    const n = await e.hall.startSession({ pcId: common.id, purchase: { mode: 'package', packageId: night }, payment: { cash: 30_000 } });
    assert.deepEqual([n.mode, n.plannedMinutes, n.paid, n.endsAt], ['package', 570, 30_000, at('08:00', 1)]);
    // Ушёл через час: по тарифу 8 000 — меньше пакета, возврат 22 000
    e.clock.t += 60 * MIN;
    const left = await e.hall.stopSession(n.id);
    assert.deepEqual([left.charge, left.refund], [8_000, 22_000]);

    // «По сумме» в VIP: 30 000 → 90 минут; продление пакетом на 3 часа
    const v = await e.hall.startSession({ pcId: vip.id, purchase: { mode: 'amount', amount: 30_000 }, payment: { card: 30_000 } });
    assert.deepEqual([v.plannedMinutes, v.paid], [90, 30_000]);
    const longer = await e.hall.extendSession(v.id, { purchase: { mode: 'package', packageId: three }, payment: { cash: 45_000 } });
    assert.deepEqual([longer.plannedMinutes, longer.paid, longer.endsAt], [270, 75_000, v.endsAt! + 180 * MIN]);
    // Пакет убрали из продажи — в сессии он остался, новому гостю не продать
    e.hall.removePackage(three);
    assert.equal(await code(() => e.hall.quote('VIP', { mode: 'package', packageId: three })), 'NOT_FOUND');
    assert.equal(e.db.get<{ title: string }>(`SELECT title FROM session_blocks WHERE kind = 'package' ORDER BY id DESC`)!.title, '3 часа VIP');
  });

  test('пересадка в пределах зоны, обслуживание, сообщение и выключение', async () => {
    const e = await setup();
    e.hall.setTariff({ hourlyRate: 12_000 });
    const a = await e.pc('ПК 1', 'Общий');
    const b = await e.pc('ПК 2', 'Общий');
    const vip = await e.pc('VIP 1', 'VIP');
    const s = await e.hall.startSession({ pcId: a.id, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } });
    e.clock.t += 15 * MIN;

    assert.equal(await code(() => e.hall.moveSession(s.id, vip.id)), 'WRONG_ZONE');
    e.hall.setService(b.id, true);
    await b.sim.until(() => b.sim.state?.service === true);
    assert.equal(await code(() => e.hall.moveSession(s.id, b.id)), 'PC_SERVICE');
    assert.equal(await code(() => e.hall.startSession({ pcId: b.id })), 'PC_SERVICE');
    assert.equal(e.hall.snapshot().find((p) => p.id === b.id)!.status, 'service');
    assert.equal(await code(() => e.hall.setService(a.id, true)), 'PC_BUSY');
    e.hall.setService(b.id, false);

    const moved = await e.hall.moveSession(s.id, b.id);
    assert.deepEqual([moved.pcId, moved.pcName, moved.endsAt, moved.paid], [b.id, 'ПК 2', s.endsAt, 12_000]);
    assert.equal(a.sim.locked, true);
    assert.equal(b.sim.locked, false);
    assert.equal(b.sim.state?.session?.endsAt, s.endsAt);
    assert.deepEqual(e.hall.snapshot().map((p) => p.status), ['free', 'busy', 'free']);
    assert.equal(await code(() => e.hall.removePc(b.id)), 'PC_BUSY');

    // Сообщение на экран и выключение — с подтверждением
    assert.equal(await e.hub.sendMessage(b.id, 'Осталось 5 минут'), true);
    assert.equal(await e.hub.power(a.id, 'shutdown'), true);
    assert.deepEqual([b.sim.messages, a.sim.power], [['Осталось 5 минут'], ['shutdown']]);
    a.sim.close();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await e.hub.sendMessage(a.id, 'ау'), false, 'компьютер не на связи');

    // Переименование доходит до экрана; зону занятого компьютера не меняют
    e.hall.renamePc(b.id, { name: 'ПК 2 (окно)' });
    await b.sim.until(() => b.sim.state?.pcName === 'ПК 2 (окно)');
    assert.equal(await code(() => e.hall.renamePc(b.id, { name: 'ПК 2', zone: 'VIP' })), 'PC_BUSY');
    assert.equal(await code(() => e.hall.renamePc(b.id, { name: 'VIP 1' })), 'DUPLICATE');
  });

  test('обрыв связи и перезапуск сервера зала: сессия продолжается, компьютер получает состояние при подключении', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tillo-hall-'));
    const file = join(dir, 'hall.db');
    try {
      let e = await setup(file);
      e.hall.setTariff({ hourlyRate: 12_000 });
      e.hall.setClubName('Arena');
      const a = await e.pc('ПК 1');
      const s = await e.hall.startSession({ pcId: a.id, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } });
      const key = a.sim.key!;

      // Выдернули кабель: компьютер доигрывает по времени, которое уже знает; касса видит «не на связи»
      a.sim.close();
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(a.sim.locked, false);
      assert.deepEqual(e.hall.snapshot().map((p) => [p.online, p.status]), [[false, 'busy']]);
      // Пока связи нет, администратор поставил паузу — компьютер узнает о ней при подключении
      e.clock.t += 10 * MIN;
      await e.hall.pauseSession(s.id);
      await a.sim.connect();
      assert.deepEqual([a.sim.locked, a.sim.state?.session?.paused, a.sim.state?.session?.remainingMs, a.sim.state?.club], [true, true, 50 * MIN, 'Arena']);
      await e.hall.resumeSession(s.id);
      assert.equal(a.sim.locked, false);

      // Зависшая сессия «старт без подтверждения» после перезапуска не остаётся
      e.db.run(
        `INSERT INTO sessions (ext_id, pc_id, pc_name, zone, mode, status, tariff, started_at) VALUES ('x', ?, 'ПК 9', '', 'unlimited', 'starting', '{}', ?)`,
        e.hall.addPc({ name: 'ПК 9' }).id,
        e.clock.t,
      );

      // Сервер зала перезапустили (выключили компьютер администратора)
      const t = e.clock.t;
      await e.close();
      e = await setup(file, t + 5 * MIN);
      assert.equal(e.hall.clubName, 'Arena');
      const restored = e.hall.session(s.id);
      assert.deepEqual([restored.status, restored.remainingMs, restored.paid], ['active', 45 * MIN, 12_000]);
      assert.equal(e.db.get<{ status: string }>(`SELECT status FROM sessions WHERE ext_id = 'x'`)!.status, 'cancelled');
      const back = e.sim();
      await back.connect(key);
      assert.deepEqual([back.locked, back.state?.session?.id, back.state?.session?.endsAt], [false, s.extId, restored.endsAt]);

      // Сервер зала был выключен, когда время вышло: при первом же такте сессия закрывается по времени окончания
      const t2 = e.clock.t;
      await e.close();
      e = await setup(file, t2 + 3 * 60 * MIN);
      const expired = e.hall.tick();
      assert.deepEqual(expired.map((x) => [x.status, x.endedAt, x.charge, x.playedMinutes]), [['done', restored.endsAt, 12_000, 60]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('чужая программа в сети: мусор, команды без входа и большие пакеты не проходят', async () => {
    const e = await setup();
    const { id } = e.hall.addPc({ name: 'ПК 1' });
    const x = e.sim();
    await assert.rejects(x.pair('123'), /BAD_MESSAGE/);
    // Команда без кода и ключа
    const y = e.sim();
    await assert.rejects(y.connect('k'.repeat(40)), /BAD_KEY/);
    assert.equal(y.closeCode ?? CLOSE.REVOKED, CLOSE.REVOKED);
    // Три непонятных сообщения подряд — соединение закрывается
    const z = e.sim();
    await assert.rejects(z.pair('abc'), /BAD_MESSAGE/);
    z.sendRaw('не json');
    z.sendRaw(JSON.stringify({ t: 'state', state: { locked: false } }));
    await z.until(() => z.closeCode !== null);
    assert.equal(z.closeCode, CLOSE.REJECTED);
    assert.equal(e.hub.isOnline(id), false);
    assert.equal(e.hall.snapshot()[0].status, 'offline');
  });

  test('зал на 40 компьютеров: все подключаются, сессии идут одновременно', async () => {
    const e = await setup();
    e.hall.setTariff({ hourlyRate: 12_000 });
    e.hall.setTariff({ zone: 'VIP', hourlyRate: 20_000 });
    const pcs = await Promise.all(Array.from({ length: 40 }, (_, i) => e.pc(i < 30 ? `ПК ${i + 1}` : `VIP ${i - 29}`, i < 30 ? 'Общий' : 'VIP')));
    assert.equal(e.hall.snapshot().filter((p) => p.status === 'free').length, 40);

    // 30 гостей садятся разом на разное время
    const started = await Promise.all(
      pcs.slice(0, 30).map((p, i) => {
        const minutes = 30 + i * 5;
        const price = e.hall.quote('Общий', { mode: 'time', minutes }).amount;
        return e.hall.startSession({ pcId: p.id, purchase: { mode: 'time', minutes }, payment: { cash: price } });
      }),
    );
    assert.equal(started.length, 30);
    assert.equal(e.hall.snapshot().filter((p) => p.status === 'busy').length, 30);
    assert.equal(pcs.filter((p) => !p.sim.locked).length, 30);

    // Через час у тех, кто купил до часа, время вышло
    e.clock.t += 60 * MIN;
    const expired = e.hall.tick();
    assert.equal(expired.length, 7, '30, 35, …, 60 минут');
    assert.equal(e.hall.snapshot().filter((p) => p.status === 'busy').length, 23);
    assert.equal(pcs.filter((p) => !p.sim.locked).length, 23);
    // Деньги сходятся: у каждой закрытой сессии наличные равны сумме
    for (const s of expired) assert.equal(s.cash, s.charge);
    assert.equal(expired.reduce((sum, s) => sum + (s.charge ?? 0), 0), [30, 35, 40, 45, 50, 55, 60].reduce((sum, m) => sum + Math.ceil((m * 12_000) / 60 / 100) * 100, 0));
  });
});
