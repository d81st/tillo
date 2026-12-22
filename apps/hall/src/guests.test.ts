import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';
import { SimPc } from './sim.js';

/**
 * Гости с балансом: аккаунт, пополнение и выдача остатка через кассу смены, оплата времени с баланса,
 * возврат несыгранного, вход гостя с компьютера своим логином и ПИН. Компьютеры — имитаторы по настоящей связи.
 */

const TZ = 300;
const MIN = 60_000;

describe('гости с балансом', () => {
  const clock = { t: Date.UTC(2026, 10, 16, 13, 0) - TZ * MIN };
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: TZ });
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 500 });
  const sims: SimPc[] = [];
  const pcs: number[] = [];
  let aziz = 0;
  let bek = 0;

  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      return (err as HallError).code;
    }
    return 'OK';
  };
  const rejects = (p: Promise<unknown>, want: string) => assert.rejects(p, (e: HallError) => e.code === want, want);
  const balance = (id: number) => hall.guests.get(id).balance;
  const ops = (id: number) => hall.guests.ops(id).map((o) => [o.kind, o.amount, o.balanceAfter]);

  before(async () => {
    const port = await hub.listen(0, '127.0.0.1');
    hall.setTariff({ hourlyRate: 12_000 });
    for (const name of ['ПК 1', 'ПК 2', 'ПК 3']) {
      const pc = hall.addPc({ name, zone: 'Общий' });
      const sim = new SimPc(`ws://127.0.0.1:${port}/agent`, { now: () => clock.t, statusMs: 60_000 });
      await sim.pair(pc.code);
      sims.push(sim);
      pcs.push(pc.id);
    }
  });
  after(async () => {
    for (const s of sims) s.close();
    await hub.close();
    db.close();
  });

  test('аккаунт гостя: имя, телефон, логин и ПИН', () => {
    const g = hall.guests.add({ name: ' Азиз ', phone: '+998 (90) 123-00-01', login: 'Aziz', pin: '1234' });
    aziz = g.id;
    assert.deepEqual([g.name, g.phone, g.login, g.hasPin, g.balance, g.active], ['Азиз', '+998901230001', 'aziz', true, 0, true]);
    bek = hall.guests.add({ name: 'Бек' }).id;
    assert.deepEqual([hall.guests.get(bek).login, hall.guests.get(bek).hasPin], [null, false]);

    assert.equal(code(() => hall.guests.add({ name: '' })), 'VALIDATION');
    assert.equal(code(() => hall.guests.add({ name: 'Двойник', login: 'AZIZ' })), 'DUPLICATE');
    assert.equal(code(() => hall.guests.add({ name: 'Кириллица', login: 'азиз' })), 'VALIDATION');
    assert.equal(code(() => hall.guests.add({ name: 'Короткий ПИН', login: 'short', pin: '12' })), 'VALIDATION');
    assert.equal(code(() => hall.guests.add({ name: 'ПИН без логина', pin: '1234' })), 'VALIDATION');
    // ПИН в базе — не открытым текстом
    assert.ok(!JSON.stringify(db.all('SELECT * FROM guests')).includes('1234'));

    // Поиск: по имени (кириллица без учёта регистра), логину и цифрам телефона
    assert.deepEqual(hall.guestList('ази').map((x) => x.name), ['Азиз']);
    assert.deepEqual(hall.guestList('AZ').map((x) => x.name), ['Азиз']);
    assert.deepEqual(hall.guestList('1230001').map((x) => x.name), ['Азиз']);
    assert.equal(hall.guestList('').length, 2);

    hall.guests.update(bek, { login: 'bek_07', pin: '777777', phone: '901112233' });
    assert.deepEqual([hall.guests.get(bek).login, hall.guests.get(bek).hasPin], ['bek_07', true]);
    assert.equal(code(() => hall.guests.update(bek, { login: 'aziz' })), 'DUPLICATE');
  });

  test('пополнение и выдача остатка идут через кассу смены', () => {
    // Без смены деньги принять некуда
    assert.equal(code(() => hall.topUpGuest(aziz, { payment: { cash: 50_000 } })), 'NO_SHIFT');
    hall.openShift({ cashStart: 100_000, operator: 'Дильшод' });

    assert.equal(hall.topUpGuest(aziz, { payment: { cash: 50_000 }, operator: 'Дильшод' }).balance, 50_000);
    assert.equal(hall.topUpGuest(aziz, { payment: { cash: 10_000, card: 20_000 }, operator: 'Дильшод' }).balance, 80_000);
    assert.equal(code(() => hall.topUpGuest(aziz, { payment: {} })), 'VALIDATION');
    assert.equal(code(() => hall.topUpGuest(aziz, { payment: { balance: 5_000 } })), 'VALIDATION');
    assert.equal(code(() => hall.topUpGuest(aziz, { payment: { cash: -1 } })), 'VALIDATION');

    assert.equal(code(() => hall.payOutGuest(aziz, { amount: 90_000, method: 'cash' })), 'NO_BALANCE');
    assert.equal(hall.payOutGuest(aziz, { amount: 20_000, method: 'cash', operator: 'Дильшод' }).balance, 60_000);
    assert.deepEqual(ops(aziz), [['payout', -20_000, 60_000], ['topup', 30_000, 80_000], ['topup', 50_000, 50_000]]);

    const shift = hall.currentShift()!;
    assert.deepEqual([shift.cash, shift.card], [{ sales: 60_000, refunds: 20_000, net: 40_000 }, { sales: 20_000, refunds: 0, net: 20_000 }]);
    assert.deepEqual([shift.cashExpected, shift.topups, shift.payouts, shift.fromBalance], [140_000, 80_000, 20_000, 0]);
    assert.equal(hall.guests.totalBalance(), 60_000);
  });

  test('время с баланса: полностью, вместе с наличными, не больше, чем на балансе', async () => {
    const hour = { mode: 'time' as const, minutes: 60 };
    // С баланса платит только гость с аккаунтом
    await rejects(hall.startSession({ pcId: pcs[0], purchase: hour, payment: { balance: 12_000 } }), 'VALIDATION');
    await rejects(hall.startSession({ pcId: pcs[0], guestId: bek, purchase: hour, payment: { balance: 12_000 } }), 'NO_BALANCE');
    assert.equal(sims[0].locked, true, 'отказ — компьютер остаётся закрытым');

    const s = await hall.startSession({ pcId: pcs[0], guestId: aziz, purchase: hour, payment: { balance: 12_000 }, operator: 'Дильшод' });
    assert.deepEqual([s.guestName, s.guestId, s.paid, s.balance, s.cash, balance(aziz)], ['Азиз', aziz, 12_000, 12_000, 0, 48_000]);
    assert.deepEqual([sims[0].locked, sims[0].state?.session?.account], [false, true]);
    assert.equal(hall.guestList('азиз')[0].pcName, 'ПК 1');
    // Один аккаунт — одна идущая сессия
    await rejects(hall.startSession({ pcId: pcs[1], guestId: aziz, purchase: hour, payment: { balance: 12_000 } }), 'GUEST_BUSY');

    // Продление: часть с баланса, часть наличными
    const ext = await hall.extendSession(s.id, { purchase: hour, payment: { balance: 5_000, cash: 7_000 }, operator: 'Дильшод' });
    assert.deepEqual([ext.paid, ext.balance, ext.cash, balance(aziz)], [24_000, 17_000, 7_000, 43_000]);
    await rejects(hall.extendSession(s.id, { purchase: hour, payment: { balance: 20_000 } }), 'PAYMENT_MISMATCH');
    await rejects(hall.extendSession(s.id, { purchase: { mode: 'time', minutes: 300 }, payment: { balance: 60_000 } }), 'NO_BALANCE');

    // Ушёл через 30 минут из двух часов. Возврат 18 000: наличные — наличными, остальное — на баланс
    clock.t += 30 * MIN;
    const done = await hall.stopSession(s.id, { refundTo: 'cash', operator: 'Дильшод' });
    assert.deepEqual([done.charge, done.refund, done.cash, done.balance, balance(aziz)], [6_000, 18_000, 0, 6_000, 54_000]);
    assert.deepEqual(ops(aziz).slice(0, 3), [['return', 11_000, 54_000], ['spend', -5_000, 43_000], ['spend', -12_000, 48_000]]);
    const shift = hall.currentShift()!;
    // В кассе: +7 000 наличными за продление и −7 000 возврат; с баланса за смену ушло 6 000
    assert.deepEqual([shift.cash.net, shift.fromBalance, shift.cashExpected], [40_000, 6_000, 140_000]);
  });

  test('возврат на баланс: наличные остаются в кассе, гостю — пополнение', async () => {
    const s = await hall.startSession({ pcId: pcs[0], guestId: aziz, purchase: { mode: 'time', minutes: 120 }, payment: { cash: 24_000 }, operator: 'Дильшод' });
    clock.t += 60 * MIN;
    // Без аккаунта на баланс вернуть нельзя
    const anon = await hall.startSession({ pcId: pcs[1], purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Дильшод' });
    await rejects(hall.stopSession(anon.id, { refundTo: 'balance' }), 'VALIDATION');
    await hall.stopSession(anon.id, { refundTo: 'cash' });

    const cashBefore = hall.currentShift()!.cashExpected;
    const done = await hall.stopSession(s.id, { refundTo: 'balance', operator: 'Дильшод' });
    assert.deepEqual([done.charge, done.refund, done.cash, done.balance, balance(aziz)], [12_000, 12_000, 12_000, 0, 66_000]);
    assert.deepEqual(ops(aziz)[0], ['topup', 12_000, 66_000]);
    assert.equal(hall.currentShift()!.cashExpected, cashBefore, 'из кассы ничего не выдано');
    // Сайту уйдёт: сессия на 12 000 наличными и пополнение на 12 000 наличными — в сумме те же 24 000
    const up = hall.uploadQueue().find((x) => x.extId === done.extId)!;
    assert.deepEqual([up.amount, up.cash, up.balance, up.balanceAfter, up.customerPhone], [12_000, 12_000, 0, 66_000, '+998901230001']);
    const top = hall.guests.uploadQueue().at(-1)!;
    assert.deepEqual([top.kind, top.amount, top.cash, top.balanceAfter, top.guestPhone, top.note], ['topup', 12_000, 12_000, 66_000, '+998901230001', 'Остаток сессии, ПК 1']);
  });

  test('без лимита: оплата при завершении — с баланса и наличными', async () => {
    const s = await hall.startSession({ pcId: pcs[0], guestId: aziz, operator: 'Дильшод' });
    clock.t += 90 * MIN;
    assert.equal(hall.previewStop(s.id).toPay, 18_000);
    await rejects(hall.stopSession(s.id, { payment: { balance: 70_000 } }), 'NO_BALANCE');
    const done = await hall.stopSession(s.id, { payment: { balance: 10_000, card: 8_000 }, operator: 'Дильшод' });
    assert.deepEqual([done.charge, done.balance, done.card, balance(aziz)], [18_000, 10_000, 8_000, 56_000]);
    const up = hall.uploadQueue().find((x) => x.extId === done.extId)!;
    assert.deepEqual([up.amount, up.card, up.balance, up.balanceAfter], [18_000, 8_000, 10_000, 56_000]);
  });

  test('гость садится сам: логин и ПИН, времени — на сколько хватает баланса', async () => {
    hall.topUpGuest(bek, { payment: { cash: 5_050 }, operator: 'Дильшод' });
    hall.closeShift({ cashCounted: 0, operator: 'Дильшод' });

    // Неверный ПИН, неизвестный логин, закрытый аккаунт — один и тот же ответ
    assert.deepEqual(await sims[1].login('bek_07', '000000'), { ok: false, code: 'BAD_LOGIN', message: 'Неверный логин или ПИН' });
    assert.equal((await sims[1].login('nobody', '1234')).code, 'BAD_LOGIN');
    assert.equal(sims[1].locked, true);

    // Смена закрыта, но время с баланса через кассу не идёт — гость садится
    const ok = await sims[1].login('BEK_07', '777777');
    assert.deepEqual(ok, { ok: true });
    await sims[1].until(() => !sims[1].locked);
    const s = hall.snapshot()[1].session!;
    // 5 050 сум при 200 сум за минуту: 25 минут стоят 5 000 — на 26-ю не хватает
    assert.deepEqual([s.guestName, s.plannedMinutes, s.paid, s.balance, balance(bek)], ['Бек', 25, 5_000, 5_000, 50]);
    assert.equal(sims[1].state?.session?.account, true);

    // Тот же аккаунт на другом компьютере — нельзя; на своём после перезагрузки — можно
    assert.equal((await sims[2].login('bek_07', '777777')).code, 'GUEST_BUSY');
    assert.equal((await sims[1].login('bek_07', '777777')).ok, true);
    assert.equal(hall.snapshot()[1].session!.id, s.id, 'вторая сессия не появилась');

    // Сам закончил через 10 минут: 3 000 вернулись на баланс, смена для этого не нужна
    clock.t += 10 * MIN;
    assert.equal((await sims[1].logout()).ok, true);
    await sims[1].until(() => sims[1].locked);
    assert.equal(balance(bek), 3_050);
    const done = hall.session(s.id);
    assert.deepEqual([done.status, done.charge, done.refund, done.balance], ['done', 2_000, 3_000, 2_000]);
    assert.deepEqual(hall.events(4).map((e) => e.kind), ['guest.logout', 'session.stop', 'guest.login', 'session.start']);

    // Обычную сессию (без аккаунта) с компьютера не завершить; пустой баланс — не сесть
    assert.equal((await sims[2].logout()).code, 'NOT_ACTIVE');
    hall.openShift({ cashStart: 0, operator: 'Дильшод' });
    hall.payOutGuest(bek, { amount: 3_000, method: 'cash', operator: 'Дильшод' });
    assert.deepEqual(await sims[1].login('bek_07', '777777'), { ok: false, code: 'NO_BALANCE', message: 'На балансе не хватает и на минуту — пополните его у администратора' });
  });

  test('время вышло само: баланс после сессии записан; подбор ПИН закрывает вход', async () => {
    assert.equal((await sims[0].login('aziz', '1234')).ok, true);
    const s = hall.snapshot()[0].session!;
    // 56 000 сум — это 280 минут
    assert.deepEqual([s.plannedMinutes, balance(aziz)], [280, 0]);
    clock.t += 280 * MIN;
    assert.equal(hall.tick().length, 1);
    const up = hall.uploadQueue().find((x) => x.extId === s.extId)!;
    assert.deepEqual([up.amount, up.balance, up.minutes, up.balanceAfter], [56_000, 56_000, 280, 0]);

    for (let i = 0; i < 5; i++) assert.equal((await sims[0].login('aziz', '0000')).code, 'BAD_LOGIN');
    assert.equal((await sims[0].login('aziz', '1234')).code, 'LOCKED', 'после пяти неверных и верный ПИН не проходит');
    clock.t += 5 * MIN + 1000;
    hall.topUpGuest(aziz, { payment: { cash: 1_000 }, operator: 'Дильшод' });
    assert.equal((await sims[0].login('aziz', '1234')).ok, true);
    await sims[0].logout();

    // Закрытый аккаунт: войти и сесть нельзя, баланс остаётся
    hall.guests.update(aziz, { active: false });
    assert.equal((await sims[0].login('aziz', '1234')).code, 'BAD_LOGIN');
    await rejects(hall.startSession({ pcId: pcs[0], guestId: aziz, purchase: { mode: 'time', minutes: 1 }, payment: { balance: 200 } }), 'GUEST_OFF');
    assert.equal(code(() => hall.topUpGuest(aziz, { payment: { cash: 1_000 } })), 'GUEST_OFF');
    hall.guests.update(aziz, { active: true, pin: null });
    assert.equal(hall.guests.get(aziz).hasPin, false);
    assert.equal((await sims[0].login('aziz', '1234')).code, 'BAD_LOGIN', 'ПИН убрали — сам гость больше не входит');
  });

  test('гости с сайта после переустановки: добавляются только незнакомые', () => {
    const known = hall.guests.get(aziz);
    const added = hall.guests.importFromSite([
      { extId: known.extId, name: 'Азиз', balance: 999_999 },
      { extId: 'site-guest-1', name: 'Сардор', phone: '+998901234567', balance: 15_000 },
      { extId: 'site-guest-2', name: '', balance: 0 },
    ]);
    assert.equal(added, 2);
    assert.equal(balance(aziz), known.balance, 'баланс знакомого гостя с сайта не перезаписывается');
    const sardor = hall.guestList('сардор')[0];
    assert.deepEqual([sardor.balance, sardor.phone, sardor.login], [15_000, '+998901234567', null]);
    assert.deepEqual(hall.guests.ops(sardor.id).map((o) => [o.kind, o.amount]), [['import', 15_000]]);
    // Взятое с сайта обратно на сайт не уходит
    assert.ok(!hall.guests.uploadQueue().some((t) => t.guestExtId === 'site-guest-1'));
    assert.equal(hall.guests.importFromSite([{ extId: 'site-guest-1', name: 'Сардор', balance: 15_000 }]), 0);
  });

  test('гость пополняет баланс с экрана компьютера: логин, ПИН и сумма — ссылка на оплату', async () => {
    const g = hall.guests.add({ name: 'Жасур', login: 'jasur', pin: '5555' });
    // Связи с сайтом нет — онлайн-пополнение недоступно, но ПИН проверяется раньше
    assert.equal((await sims[2].topup('jasur', '0000', 20_000)).code, 'BAD_LOGIN');
    assert.equal((await sims[2].topup('jasur', '5555', 20_000)).code, 'ONLINE_OFF');
    const asked: Array<[number, number]> = [];
    hub.onTopup = async (guestId, amount) => {
      asked.push([guestId, amount]);
      return { payUrl: 'https://pay.example/tok-1', amount, expiresAt: clock.t + 15 * MIN };
    };
    const r = await sims[2].topup('jasur', '5555', 20_000);
    assert.deepEqual([r.ok, r.payUrl, r.amount, r.expiresAt], [true, 'https://pay.example/tok-1', 20_000, clock.t + 15 * MIN]);
    assert.deepEqual(asked, [[g.id, 20_000]]);
    // Сумма вне пределов — касса такое сообщение не принимает
    assert.equal((await sims[2].topup('jasur', '5555', 500)).code, 'BAD_MESSAGE');
    // Ошибка сайта доходит до гостя понятным текстом
    hub.onTopup = async () => {
      throw new HallError('CLOUD_DOWN', 'Нет связи с сайтом — онлайн-оплата сейчас недоступна');
    };
    assert.deepEqual(await sims[2].topup('jasur', '5555', 20_000), { ok: false, code: 'CLOUD_DOWN', message: 'Нет связи с сайтом — онлайн-оплата сейчас недоступна' });
    hub.onTopup = null;
    assert.equal(hall.guests.get(g.id).balance, 0, 'пока не оплачено — баланс не меняется');
  });

  test('бонус за пополнение: начисляется по правилам клуба, тратится на время первым, деньгами не выдаётся', async () => {
    assert.equal(code(() => hall.setBonusTiers([{ from: 0, percent: 10 }])), 'VALIDATION');
    assert.equal(code(() => hall.setBonusTiers([{ from: 50_000, percent: 101 }])), 'VALIDATION');
    assert.equal(code(() => hall.setBonusTiers([{ from: 50_000, percent: 10 }, { from: 50_000, percent: 20 }])), 'VALIDATION');
    hall.setBonusTiers([{ from: 100_000, percent: 20 }, { from: 50_000, percent: 10 }]);
    assert.deepEqual(hall.bonusTiers(), [{ from: 50_000, percent: 10 }, { from: 100_000, percent: 20 }]);
    // Ниже первой ступени бонуса нет; бонус округляется вниз до 100 сум
    assert.deepEqual([49_999, 50_000, 55_550, 100_000].map((a) => hall.bonusFor(a)), [0, 5_000, 5_500, 20_000]);

    const g = hall.guests.add({ name: 'Тимур', login: 'timur', pin: '4321' });
    const before = hall.currentShift()!;
    const top = hall.topUpGuest(g.id, { payment: { cash: 50_000 }, operator: 'Дильшод' });
    assert.deepEqual([top.balance, top.bonus], [55_000, 5_000]);
    const shift = hall.currentShift()!;
    // В кассу пришли только деньги; бонус — отдельной строкой смены
    assert.deepEqual([shift.cashExpected - before.cashExpected, shift.topups - before.topups, shift.bonuses - before.bonuses], [50_000, 50_000, 5_000]);
    // Сайту: деньги и бонус раздельно, баланс после — вместе с бонусом
    const sent = hall.guests.uploadQueue().at(-1)!;
    assert.deepEqual([sent.kind, sent.amount, sent.bonus, sent.cash, sent.balanceAfter], ['topup', 50_000, 5_000, 50_000, 55_000]);

    // Деньгами — только то, что гость положил сам
    assert.throws(() => hall.payOutGuest(g.id, { amount: 50_001, method: 'cash' }), (e: HallError) => e.code === 'NO_BALANCE' && /бонус 5000 сум деньгами не выдаётся/.test(e.message));

    // Час за 12 000 с баланса: сначала уходит бонус (5 000), потом деньги (7 000)
    const s = await hall.startSession({ pcId: pcs[1], guestId: g.id, purchase: { mode: 'time', minutes: 60 }, payment: { balance: 12_000 }, operator: 'Дильшод' });
    assert.deepEqual([hall.guests.get(g.id).balance, hall.guests.get(g.id).bonus], [43_000, 0]);
    // Ушёл через 15 минут: возврат 9 000 — сначала деньгами (7 000), остальное бонусом (2 000)
    clock.t += 15 * MIN;
    const done = await hall.stopSession(s.id, { refundTo: 'balance', operator: 'Дильшод' });
    assert.deepEqual([done.charge, done.refund, hall.guests.get(g.id).balance, hall.guests.get(g.id).bonus], [3_000, 9_000, 52_000, 2_000]);
    assert.deepEqual(hall.guests.ops(g.id).slice(0, 2).map((o) => [o.kind, o.amount, o.bonus]), [['return', 9_000, 2_000], ['spend', -12_000, -5_000]]);

    // Забрал все свои деньги — сгорел и весь бонус
    assert.equal(hall.payOutGuest(g.id, { amount: 50_000, method: 'cash', operator: 'Дильшод' }).balance, 0);
    assert.equal(code(() => hall.payOutGuest(g.id, { amount: 100, method: 'cash' })), 'NO_BALANCE');
    const out = hall.guests.uploadQueue().at(-1)!;
    assert.deepEqual([out.kind, out.amount, out.bonus, out.balanceAfter], ['refund', 50_000, 0, 0]);

    // Подаренное без своих денег (например, за друга) деньгами не выдать, а потратить на время — можно: 2 000 сум — это 10 минут
    hall.guests.move(g.id, 'topup', 2_000, { bonus: 2_000, quiet: true });
    assert.equal(code(() => hall.payOutGuest(g.id, { amount: 100, method: 'cash' })), 'NO_BALANCE');
    assert.equal((await sims[1].login('timur', '4321')).ok, true);
    assert.equal(hall.snapshot()[1].session!.plannedMinutes, 10);
    clock.t += 10 * MIN;
    hall.tick();
    assert.deepEqual([hall.guests.get(g.id).balance, hall.guests.get(g.id).bonus], [0, 0]);
    hall.setBonusTiers([]);
    assert.equal(hall.bonusFor(1_000_000), 0);
  });

  test('правила гостей: минимум пополнения, подтверждение крупной суммы, срок аккаунта', async () => {
    const g = hall.guests.add({ name: 'Правила', login: 'rules', pin: '1234' });
    assert.equal(hall.guestRules.loginIdleSec, 60, 'автовыход с экрана входа по умолчанию — минута');
    hall.setGuestRules({ minTopup: 10_000, confirmTopup: 100_000, expireDays: 30 }, 'Админ');
    assert.equal(code(() => hall.topUpGuest(g.id, { payment: { cash: 5_000 }, operator: 'К' })), 'TOPUP_MIN');
    hall.topUpGuest(g.id, { payment: { cash: 10_000 }, operator: 'К' });
    // Крупная сумма — только с подтверждением кассира
    assert.equal(code(() => hall.topUpGuest(g.id, { payment: { cash: 100_000 }, operator: 'К' })), 'CONFIRM_LARGE');
    assert.equal(hall.guests.get(g.id).balance, 10_000, 'без подтверждения деньги не приняты');
    hall.topUpGuest(g.id, { payment: { cash: 100_000 }, operator: 'К', confirmed: true });
    assert.equal(hall.guests.get(g.id).balance, 110_000);
    // Онлайн-пополнение с экрана ПК тоже не ниже минимума
    assert.equal((await sims[0].topup('rules', '1234', 5_000)).code, 'TOPUP_MIN');
    // Неверные правила
    assert.equal(code(() => hall.setGuestRules({ minTopup: 50_000, confirmTopup: 10_000 })), 'VALIDATION');
    assert.equal(code(() => hall.setGuestRules({ expireDays: -1 })), 'VALIDATION');

    // Срок аккаунта: месяц без активности — вход закрыт, продление или пополнение возвращают
    assert.equal(hall.guests.get(g.id).expired, false);
    clock.t += 31 * 24 * 60 * MIN;
    assert.equal(hall.guests.get(g.id).expired, true);
    assert.equal((await sims[0].login('rules', '1234')).code, 'EXPIRED');
    assert.equal(hall.guests.get(g.id).balance, 110_000, 'деньги на балансе остались');
    hall.guests.renew(g.id);
    assert.equal(hall.guests.get(g.id).expired, false);
    clock.t += 31 * 24 * 60 * MIN;
    assert.equal(hall.guests.get(g.id).expired, true);
    hall.topUpGuest(g.id, { payment: { cash: 10_000 }, operator: 'К' });
    assert.equal(hall.guests.get(g.id).expired, false, 'пополнение — это тоже активность');
    // Срок 0 — без ограничения
    clock.t += 400 * 24 * 60 * MIN;
    hall.setGuestRules({ expireDays: 0 });
    assert.equal(hall.guests.get(g.id).expired, false);
    hall.setGuestRules({ minTopup: 0, confirmTopup: 0 });
  });

  test('правила клуба: гость соглашается при первом входе, после смены текста — снова', async () => {
    const g = hall.guests.add({ name: 'Согласие', login: 'agree', pin: '1234' });
    hall.topUpGuest(g.id, { payment: { cash: 6_000 }, operator: 'К' });
    hall.setGuestRules({ rulesText: '1. Не курить.\r\n2. Не шуметь.' });
    assert.equal(hall.guestRules.rulesText, '1. Не курить.\n2. Не шуметь.');
    // Правила доходят до экрана ПК
    assert.equal(hall.stateFor(pcs[0]).rulesText, '1. Не курить.\n2. Не шуметь.');
    // Без согласия — сессии нет и баланс не тронут
    assert.equal((await sims[0].login('agree', '1234')).code, 'RULES_REQUIRED');
    assert.equal(hall.snapshot()[0].session, null);
    assert.equal(hall.guests.get(g.id).balance, 6_000);
    // Согласился — вошёл, согласие запомнено
    assert.equal((await sims[0].login('agree', '1234', true)).ok, true);
    assert.notEqual(hall.guests.get(g.id).rulesAcceptedAt, null);
    await hall.guestLogout(pcs[0]);
    // Второй вход — без вопросов
    assert.equal((await sims[0].login('agree', '1234')).ok, true);
    await hall.guestLogout(pcs[0]);
    // Текст сменился — согласие нужно заново
    hall.setGuestRules({ rulesText: '1. Не курить.\n2. Не шуметь.\n3. Беречь технику.' });
    assert.equal(hall.guests.get(g.id).rulesAcceptedAt, null);
    assert.equal((await sims[0].login('agree', '1234')).code, 'RULES_REQUIRED');
    // Правил нет — никто ничего не подтверждает
    hall.setGuestRules({ rulesText: '' });
    assert.equal((await sims[0].login('agree', '1234')).ok, true);
    await hall.guestLogout(pcs[0]);
  });

  test('скидка по накопленным тратам: ступени, цена, «по сумме», вход гостя, пакеты — по настройке', async () => {
    const g = hall.guests.add({ name: 'Постоянный', login: 'regular', pin: '1234' });
    hall.topUpGuest(g.id, { payment: { cash: 200_000 }, operator: 'К' });
    const price = (m: number) => hall.quote('Общий', { mode: 'time', minutes: m }, undefined, g.id).amount;
    const play = async (minutes: number) => {
      const amount = price(minutes);
      const s = await hall.startSession({ pcId: pcs[2], guestId: g.id, purchase: { mode: 'time', minutes }, payment: { balance: amount }, operator: 'К' });
      clock.t += minutes * MIN;
      hall.tick();
      return { id: s.id, amount };
    };
    // Скидок нет: час стоит 12 000
    assert.equal(hall.discountFor(g.id), 0);
    assert.equal(price(60), 12_000);
    hall.setDiscountRules({ tiers: [{ from: 50_000, percent: 10 }, { from: 20_000, percent: 5 }], packages: false, since: null }, 'Админ');
    assert.deepEqual(hall.discountRules.tiers, [{ from: 20_000, percent: 5 }, { from: 50_000, percent: 10 }], 'ступени сортируются');
    assert.equal(hall.discountCard(g.id).next?.from, 20_000);
    // Первый час — полная цена; потрачено 12 000 — до первой ступени (20 000) ещё далеко
    assert.equal((await play(60)).amount, 12_000);
    assert.equal(hall.spentBy(g.id), 12_000);
    assert.equal(price(60), 12_000);
    // Второй час тоже без скидки; потрачено 24 000 → ступень 5 %
    assert.equal((await play(60)).amount, 12_000);
    assert.equal(hall.spentBy(g.id), 24_000);
    assert.equal(hall.discountFor(g.id), 5);
    assert.equal(price(60), 11_400);
    // «По сумме»: на 11 400 со скидкой — ровно час
    assert.equal(hall.quote('Общий', { mode: 'amount', amount: 11_400 }, undefined, g.id).minutes, 60);
    // Скидка видна и в карточке, и в сессии: час за 11 400, потрачено 35 400 — ещё 5 %
    const third = await play(60);
    assert.equal(third.amount, 11_400);
    assert.deepEqual(hall.discountCard(g.id), { percent: 5, spent: 35_400, next: { from: 50_000, percent: 10 } });
    // Ушёл раньше: считается по тарифу со скидкой (30 минут из 60 — 5 700)
    const s4 = await hall.startSession({ pcId: pcs[2], guestId: g.id, purchase: { mode: 'time', minutes: 60 }, payment: { balance: price(60) }, operator: 'К' });
    clock.t += 30 * MIN;
    const done = await hall.stopSession(s4.id, { refundTo: 'balance', operator: 'К' });
    assert.equal(done.charge, 5_700);
    // Пакеты: по умолчанию без скидки, по настройке — со скидкой
    const pkg = hall.savePackage({ name: 'Скидочный пакет', zone: '', minutes: 180, untilMinute: null, price: 30_000, saleFrom: null, saleTo: null });
    assert.equal(hall.quote('Общий', { mode: 'package', packageId: pkg }, undefined, g.id).amount, 30_000);
    hall.setDiscountRules({ packages: true });
    assert.equal(hall.quote('Общий', { mode: 'package', packageId: pkg }, undefined, g.id).amount, 28_500);
    assert.equal(hall.quote('Общий', { mode: 'package', packageId: pkg }).amount, 30_000, 'гостю без аккаунта скидки нет');
    // Пересчёт «с даты»: траты до неё не считаются
    hall.setDiscountRules({ since: clock.t + 1 });
    assert.equal(hall.discountFor(g.id), 0);
    // Неверные ступени
    assert.equal(code(() => hall.setDiscountRules({ tiers: [{ from: 1000, percent: 60 }] })), 'VALIDATION');
    assert.equal(code(() => hall.setDiscountRules({ tiers: [{ from: 1000, percent: 5 }, { from: 1000, percent: 7 }] })), 'VALIDATION');
    hall.setDiscountRules({ tiers: [], packages: false, since: null });
  });

  test('реферальная программа в один уровень: друг называет, кто привёл; бонусы обоим — на первое пополнение от минимума', async () => {
    const inviter = hall.guests.add({ name: 'Приглашающий', phone: '+998 91 555-66-77', login: 'inviter', pin: '1234' });
    const friend = hall.guests.add({ name: 'Друг' });
    hall.setReferralRules({ inviterBonus: 10_000, friendBonus: 5_000, minTopup: 30_000 }, 'Админ');
    // Назвать можно по логину (любой регистр) или по телефону; чужого и себя — нет
    assert.equal(code(() => hall.setReferrerByText(friend.id, 'Нет-такого')), 'NOT_FOUND');
    assert.equal(code(() => hall.guests.setReferrer(friend.id, friend.id)), 'VALIDATION');
    hall.setReferrerByText(friend.id, '915556677', 'К');
    assert.equal(hall.guests.referralCard(friend.id).referrer?.name, 'Приглашающий');
    hall.setReferrerByText(friend.id, ' INVITER ', 'К');
    // Меньше минимума — бонусов нет, программа ждёт
    const upload = hall.guests.uploadQueue().length;
    hall.topUpGuest(friend.id, { payment: { cash: 20_000 }, operator: 'К' });
    assert.deepEqual([hall.guests.get(friend.id).balance, hall.guests.get(inviter.id).balance], [20_000, 0]);
    // Первое пополнение от минимума: оба получают бонус — подаренное время, деньгами не выдаётся
    hall.topUpGuest(friend.id, { payment: { cash: 30_000 }, operator: 'К' });
    const f = hall.guests.get(friend.id);
    const i = hall.guests.get(inviter.id);
    assert.deepEqual([f.balance, f.bonus, i.balance, i.bonus], [55_000, 5_000, 10_000, 10_000]);
    assert.equal(code(() => hall.payOutGuest(inviter.id, { amount: 1_000, method: 'cash' })), 'NO_BALANCE', 'бонус деньгами не выдать');
    // Второе пополнение — бонусов больше нет; сменить пригласившего после выплаты нельзя
    hall.topUpGuest(friend.id, { payment: { cash: 50_000 }, operator: 'К' });
    assert.equal(hall.guests.get(inviter.id).balance, 10_000);
    assert.equal(code(() => hall.setReferrerByText(friend.id, '')), 'REFERRAL_PAID');
    // Сайту ничего не уходит про бонусы: в очереди только настоящие пополнения друга (два), не бонусы
    assert.equal(hall.guests.uploadQueue().length - upload, 3);
    assert.equal(hall.guests.uploadQueue().every((o) => o.cash + o.card + o.other > 0), true);
    assert.deepEqual(hall.guests.uploadCounts().rejected, 0);
    // Карточки
    assert.deepEqual(hall.guests.referralCard(inviter.id), { referrer: null, paid: false, invited: 1, paidFriends: 1, earned: 10_000 });
    assert.equal(hall.guests.referralCard(friend.id).referrer?.name, 'Приглашающий');
    // Программа выключена (нули) — ничего не начисляется
    hall.setReferralRules({ inviterBonus: 0, friendBonus: 0 });
    const friend2 = hall.guests.add({ name: 'Второй друг' });
    hall.setReferrerByText(friend2.id, 'inviter');
    hall.topUpGuest(friend2.id, { payment: { cash: 40_000 }, operator: 'К' });
    assert.equal(hall.guests.get(inviter.id).balance, 10_000);
    assert.equal(code(() => hall.setReferralRules({ inviterBonus: -1 })), 'VALIDATION');
  });

  test('постоплата: доверенному гостю не хватает денег — недостающее в долг, после игры долг гасится с баланса и при пополнении', async () => {
    const g = hall.guests.add({ name: 'Доверенный', login: 'trusted', pin: '1234' });
    hall.topUpGuest(g.id, { payment: { cash: 6_000 }, operator: 'К' });
    // Без лимита долга — прежнее поведение: играет на свои 6 000 (30 минут)
    assert.equal(hall.guests.availableCredit(g.id), 0);
    assert.equal(code(() => hall.lendToGuest(g.id, { operator: 'К' })), 'CREDIT_LIMIT');
    assert.equal((await sims[0].login('trusted', '1234')).ok, true);
    assert.equal(hall.snapshot()[0].session!.plannedMinutes, 30);
    await hall.guestLogout(pcs[0]);
    assert.equal(hall.guests.get(g.id).balance, 6_000);

    // Лимит 100 000: за вход берётся время на 4 часа (48 000), недостающее — в долг
    assert.equal(code(() => hall.guests.setCreditLimit(g.id, -1)), 'VALIDATION');
    hall.guests.setCreditLimit(g.id, 100_000);
    assert.equal((await sims[0].login('trusted', '1234')).ok, true);
    const s = hall.snapshot()[0].session!;
    assert.equal(s.plannedMinutes, 240);
    assert.deepEqual([hall.guests.get(g.id).debt, hall.guests.get(g.id).balance], [42_000, 0], 'долг 48 000 − 6 000 своих');
    // Играл 60 минут (12 000), ушёл: неиспользованное возвращается на баланс и сразу гасит долг
    clock.t += 60 * MIN;
    await hall.guestLogout(pcs[0]);
    const after = hall.guests.get(g.id);
    assert.deepEqual([after.debt, after.balance], [12_000 - 6_000, 0], 'осталось должен за час сверх своих денег: 6 000');
    // Деньги не двигались: никаких пополнений на сайт из-за долга
    assert.equal(hall.guests.uploadQueue().filter((o) => o.guestExtId === hall.guests.get(g.id).extId).length, 1, 'только настоящее пополнение 6 000');
    // Пополнил на 20 000: сначала гасится долг 6 000, на балансе остаётся 14 000; бонус — только с остатка
    hall.setBonusTiers([{ from: 10_000, percent: 10 }]);
    hall.topUpGuest(g.id, { payment: { cash: 20_000 }, operator: 'К' });
    const topped = hall.guests.get(g.id);
    assert.deepEqual([topped.debt, topped.balance, topped.bonus], [0, 14_000 + 1_400, 1_400], 'бонус 10% с 14 000, а не с 20 000');
    hall.setBonusTiers([]);
    // Журнал баланса: сначала (новее) погашение при пополнении, раньше — после игры
    assert.deepEqual(hall.guests.ops(g.id).filter((o) => o.note === 'Погашение долга').map((o) => o.amount), [-6_000, -36_000]);
  });

  test('постоплата: кассир даёт в долг по праву в пределах лимита; закрытый аккаунт и превышение — отказ', async () => {
    const g = hall.guests.add({ name: 'Кредитный', login: 'creditor', pin: '1234' });
    hall.guests.setCreditLimit(g.id, 30_000);
    assert.equal(code(() => hall.lendToGuest(g.id, { amount: 40_000, operator: 'К' })), 'CREDIT_LIMIT');
    const lent = hall.lendToGuest(g.id, { amount: 10_000, operator: 'К' });
    assert.deepEqual([lent.balance, lent.debt], [10_000, 10_000]);
    // Без суммы — весь доступный остаток лимита
    assert.deepEqual([hall.lendToGuest(g.id, { operator: 'К' }).debt, hall.guests.availableCredit(g.id)], [30_000, 0]);
    assert.equal(code(() => hall.lendToGuest(g.id, { operator: 'К' })), 'CREDIT_LIMIT', 'лимит исчерпан');
    // Деньги выдать нельзя: баланс — это долг
    assert.equal(code(() => hall.payOutGuest(g.id, { amount: 1_000, method: 'cash' })), 'NO_BALANCE');
    // Гость сыграл час и ушёл с долгом; закрытому аккаунту в долг не дают
    hall.guests.update(g.id, { active: false });
    assert.equal(hall.guests.availableCredit(g.id), 0);
  });
});
