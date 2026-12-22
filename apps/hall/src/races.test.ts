import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';
import { AgentHub } from './agents.js';
import { Db } from './db.js';
import { Hall, HallError, type HallOptions, type PcLink, type SessionView } from './hall.js';
import type { PcState } from './protocol.js';
import { Staff } from './staff.js';

/**
 * Что успевает измениться, пока касса ждёт (учебник, глава 45): смену сдали, гость потратил баланс, компьютер забронировали,
 * диск кончился. Связь с компьютерами подставная — ответ приходит тогда, когда решит проверка.
 */

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 16, 7);
const HOUR_PACK = { purchase: { mode: 'time' as const, minutes: 60 }, payment: { cash: 12_000 }, operator: 'Кассир' };
const code = (c: string) => (e: unknown) => (e as HallError).code === c;
const closers: Array<() => unknown> = [];
after(async () => {
  for (const c of closers) await c();
});

function setup(opts: HallOptions = {}) {
  const clock = { t: T0 };
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: 300, ...opts });
  hall.setTariff({ hourlyRate: 12_000 });
  hall.openShift({ cashStart: 0, operator: 'Кассир' });
  const link: PcLink & { online: boolean; sent: Array<{ pcId: number; state: PcState }>; meanwhile: (() => unknown) | null } = {
    online: true,
    sent: [],
    /** Что происходит, пока компьютер отвечает */
    meanwhile: null,
    isOnline: () => link.online,
    drop: () => {},
    push: async (pcId: number, state: PcState) => {
      link.sent.push({ pcId, state });
      const f = link.meanwhile;
      link.meanwhile = null;
      await f?.();
      return true;
    },
  };
  hall.attach(link);
  return { clock, db, hall, link, pc: (name: string, mac?: string) => hall.addPc({ name, mac }).id };
}
type Env = ReturnType<typeof setup>;
const status = (e: Env, pcId: number) => e.hall.snapshot().find((p) => p.id === pcId)?.session?.status ?? null;

test('смену сдали, пока компьютер отвечал: в сданную смену деньги не попадают, сессии нет', async () => {
  const e = setup();
  const pc = e.pc('ПК 1');
  e.link.meanwhile = () => e.hall.closeShift({ cashCounted: 0, operator: 'Кассир' });
  await assert.rejects(e.hall.startSession({ pcId: pc, ...HOUR_PACK }), code('NO_SHIFT'));
  const [closed] = e.hall.lastShifts();
  assert.deepEqual([closed.cash.net, closed.discrepancy, closed.sessionsStarted], [0, 0, 0]);
  assert.equal(status(e, pc), null);
  // Сдали и сразу открыли следующую — деньги идут в неё
  e.hall.openShift({ cashStart: 0, operator: 'Второй' });
  e.link.meanwhile = () => {
    e.hall.closeShift({ cashCounted: 0, operator: 'Второй' });
    e.hall.openShift({ cashStart: 0, operator: 'Третий' });
  };
  await e.hall.startSession({ pcId: pc, ...HOUR_PACK });
  assert.deepEqual(e.hall.lastShifts(2).map((s) => [s.cash.net, s.sessionsStarted]), [[12_000, 1], [0, 0]]);
});

test('сбой посреди старта: компьютер не остаётся занятым навсегда', async () => {
  const e = setup();
  const pc = e.pc('ПК 1');
  e.link.meanwhile = () => {
    throw new Error('связь');
  };
  await assert.rejects(e.hall.startSession({ pcId: pc, ...HOUR_PACK }), /связь/);
  assert.equal((await e.hall.startSession({ pcId: pc, ...HOUR_PACK })).status, 'active');
  assert.equal(e.hall.currentShift()!.cash.net, 12_000);
});

test('пока компьютер включался, его поставили на обслуживание или перевели в другую зону', async () => {
  const e = setup({ wake: async () => {}, wakeWaitMs: 1000 });
  const pc = e.pc('ПК 1', 'AA:BB:CC:DD:EE:01');
  const boot = (f: () => unknown) => {
    e.link.online = false;
    const s = e.hall.startSession({ pcId: pc, ...HOUR_PACK });
    f();
    e.link.online = true;
    return s;
  };
  await assert.rejects(boot(() => e.hall.setService(pc, true)), code('PC_SERVICE'));
  e.hall.setService(pc, false);
  e.hall.setTariff({ zone: 'VIP', hourlyRate: 20_000 });
  await assert.rejects(boot(() => e.hall.renamePc(pc, { name: 'ПК 1', zone: 'VIP' })), code('PAYMENT_MISMATCH'), 'цена — новой зоны');
  assert.equal(e.hall.currentShift()!.cash.net, 0);
});

test('штраф: снятые минуты не возвращаются деньгами, если гость уйдёт раньше', async () => {
  const e = setup();
  const s = await e.hall.startSession({ pcId: e.pc('ПК 1'), ...HOUR_PACK });
  e.clock.t += 10 * MIN;
  assert.equal(e.hall.previewStop(s.id).refund, 10_000);
  await e.hall.adjustSession(s.id, { minutes: -30, reason: 'курил', operator: 'Админ' });
  assert.deepEqual(e.hall.previewStop(s.id), { charge: 8000, refund: 4000, toPay: 0, playedMinutes: 10 });
  // Штраф отменили бесплатным временем — и деньги снова как без него
  await e.hall.adjustSession(s.id, { minutes: 30, reason: 'ошибся', operator: 'Админ' });
  assert.equal(e.hall.previewStop(s.id).refund, 10_000);
  await e.hall.adjustSession(s.id, { minutes: -30, reason: 'курил', operator: 'Админ' });
  const done = await e.hall.stopSession(s.id, { refundTo: 'cash', operator: 'Кассир' });
  assert.deepEqual([done.charge, done.refund, done.cash, done.playedMinutes], [8000, 4000, 8000, 10]);
  assert.equal(e.hall.currentShift()!.cash.net, 8000);
});

test('прайс с сайта: компьютеры узнают один раз и только записанный', () => {
  const e = setup();
  const ids = Array.from({ length: 5 }, (_, i) => e.pc(`ПК ${i}`));
  const pack = (n: number, name = `Пакет ${n}`) => ({ key: `k${n}`, name, zone: '', minutes: 60 * n, untilMinute: null, price: 9000 * n, saleFrom: null, saleTo: null });
  e.link.sent = [];
  e.hall.applySitePrices({ tariffs: [{ zone: '', hourlyRate: 15_000, bands: [] }, { zone: 'VIP', hourlyRate: 20_000, bands: [] }], packages: [pack(1), pack(2)] });
  assert.deepEqual(e.link.sent.map((x) => x.pcId), ids);
  assert.deepEqual(e.link.sent[0].state.prices.map((p) => p.title), ['1 час', 'Пакет 1', 'Пакет 2']);
  e.link.sent = [];
  assert.throws(() => e.hall.applySitePrices({ tariffs: [{ zone: '', hourlyRate: 1, bands: [] }], packages: [pack(1, '')] }), code('VALIDATION'));
  assert.equal(e.link.sent.length, 0, 'отменённый прайс на экраны не попал');
  assert.equal(e.hall.stateFor(ids[0]).prices[0].price, '15 000 сум');
  e.hall.setTariff({ hourlyRate: 16_000 });
  assert.equal(e.link.sent.length, 5, 'после ошибки обычные правки доходят');
});

test('пересадка на забронированный компьютер — только с подтверждением; своя бронь закрывается', async () => {
  const e = setup();
  const [a, b, c] = [e.pc('ПК 1'), e.pc('ПК 2'), e.pc('ПК 3')];
  const guest = e.hall.guests.add({ name: 'Азиз' });
  const time = { from: T0 + 10 * MIN, to: T0 + 120 * MIN, operator: 'Кассир' };
  e.hall.createBooking({ pcIds: [b], guestName: 'Бек', ...time });
  const [own] = e.hall.createBooking({ pcIds: [c], guestName: 'Азиз', guestId: guest.id, ...time });
  const s = await e.hall.startSession({ pcId: a, guestId: guest.id, ...HOUR_PACK });
  await assert.rejects(e.hall.moveSession(s.id, b), code('RESERVED'));
  assert.equal((await e.hall.moveSession(s.id, b, 'Кассир', true)).pcId, b);
  assert.equal(e.hall.bookings.nextFor(b)?.guestName, 'Бек', 'чужая бронь осталась');
  await e.hall.moveSession(s.id, c);
  assert.equal(e.hall.bookings.get(own.id).status, 'arrived');
});

test('бронь: компьютер, указанный дважды, бронируется один раз; компьютер с бронью не убрать', () => {
  const e = setup();
  const pc = e.pc('ПК 1');
  const made = e.hall.createBooking({ pcIds: [pc, pc], from: T0 + 60 * MIN, to: T0 + 120 * MIN, guestName: 'Бек', operator: 'Кассир' });
  assert.equal(made.length, 1);
  assert.throws(() => e.hall.removePc(pc), code('PC_BOOKED'));
  e.hall.cancelBooking(made[0].id);
  e.hall.removePc(pc);
});

test('пауза всем отключившимся: одну сессию завершили по ходу — остальные всё равно на паузе', async () => {
  const e = setup();
  const pcs = [e.pc('ПК 1'), e.pc('ПК 2'), e.pc('ПК 3')];
  const s: SessionView[] = [];
  for (const pcId of pcs) s.push(await e.hall.startSession({ pcId, ...HOUR_PACK }));
  e.link.online = false;
  e.link.meanwhile = () => e.hall.stopSession(s[1].id, { operator: 'Кассир' });
  assert.equal((await e.hall.pauseOffline({ operator: 'Кассир' })).paused, 2);
  assert.deepEqual(pcs.map((id) => status(e, id)), ['paused', null, 'paused']);
});

test('диск полон: касса не падает, одна застрявшая сессия не мешает закрыть остальные', async () => {
  const e = setup();
  const pcs = [e.pc('ПК 1'), e.pc('ПК 2')];
  for (const pcId of pcs) await e.hall.startSession({ pcId, ...HOUR_PACK });
  e.db.exec(`CREATE TRIGGER stuck BEFORE UPDATE ON sessions WHEN OLD.pc_id = ${pcs[0]} BEGIN SELECT RAISE(ABORT, 'диск полон'); END`);
  e.clock.t += 61 * MIN;
  assert.deepEqual(e.hall.tick().map((s) => s.pcId), [pcs[1]]);
  e.db.exec('DROP TRIGGER stuck');
  assert.deepEqual(e.hall.tick().map((s) => s.pcId), [pcs[0]], 'место появилось — закрылась и она');
});

test('связь: за другой компьютер не ответить; сбой на сообщении отключает один компьютер, а не кассу', async () => {
  const e = setup();
  const hub = new AgentHub(e.hall, { ackTimeoutMs: 300, pingMs: 60_000 });
  const url = `ws://127.0.0.1:${await hub.listen(0, '127.0.0.1')}/agent`;
  closers.push(() => hub.close());
  const connect = async (name: string) => {
    const { id, code: pair } = e.hall.addPc({ name });
    const ws = new WebSocket(url);
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'pair', code: pair }));
    await new Promise<void>((r) => ws.on('message', (m) => JSON.parse(String(m)).t === 'welcome' && r()));
    return { id, ws };
  };
  const [silent, other] = [await connect('Молчит'), await connect('Чужой')];
  silent.ws.on('message', (m) => {
    // Номер — настоящий, но отвечает не тот компьютер
    const { t, id } = JSON.parse(String(m)) as { t: string; id: number };
    if (t === 'state') other.ws.send(JSON.stringify({ t: 'ack', id, ok: true }));
  });
  await assert.rejects(e.hall.startSession({ pcId: silent.id, ...HOUR_PACK }), code('PC_NO_ANSWER'));

  e.db.exec(`CREATE TRIGGER full BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'диск полон'); END`);
  const closed = new Promise<number>((r) => other.ws.once('close', r));
  other.ws.send(JSON.stringify({ t: 'call' }));
  assert.equal(await closed, 1011);
  // Сервер узнаёт о закрытии чуть позже самого компьютера
  for (let i = 0; hub.isOnline(other.id) && i < 50; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([hub.isOnline(silent.id), hub.isOnline(other.id)], [true, false]);
});

test('цены и зоны: кто, что и с какой на какую поменял — в журнале; отказ следа не оставляет', () => {
  const e = setup();
  const pc = e.pc('ПК 1');
  const pack = { name: 'Ночь', zone: '', minutes: 480, untilMinute: null, price: 40_000, saleFrom: null, saleTo: null };
  e.hall.setTariff({ hourlyRate: 1000 }, 'Шахзод');
  e.hall.setTariff({ hourlyRate: 12_000, bands: [{ from: 0, to: 480, hourlyRate: 100 }] }, 'Шахзод');
  const id = e.hall.savePackage(pack, 'Шахзод');
  e.hall.savePackage({ ...pack, id, price: 500 }, 'Шахзод');
  e.hall.removePackage(id, 'Шахзод');
  e.hall.removePackage(id, 'Шахзод');
  e.hall.renamePc(pc, { name: 'ПК 1', zone: 'VIP' }, 'Шахзод');
  e.hall.renamePc(pc, { name: 'ПК 1', zone: 'VIP' }, 'Шахзод');
  assert.throws(() => e.hall.setTariff({ hourlyRate: -1 }, 'Шахзод'), code('VALIDATION'));
  assert.throws(() => e.hall.savePackage({ ...pack, id: 99 }, 'Шахзод'), code('NOT_FOUND'));
  const log = e.hall.events().filter((x) => x.operator === 'Шахзод').reverse();
  assert.deepEqual(log.map((x) => [x.kind, x.data]), [
    ['prices.tariff', { zone: '', was: 12_000, now: 1000, bands: false }],
    ['prices.tariff', { zone: '', was: 1000, now: 12_000, bands: true }],
    ['prices.package', { name: 'Ночь', was: null, now: 40_000 }],
    ['prices.package', { name: 'Ночь', was: 40_000, now: 500 }],
    ['prices.package_remove', { name: 'Ночь', was: 500 }],
    ['pc.rename', { was: 'ПК 1', name: 'ПК 1', wasZone: '', zone: 'VIP' }],
  ]);
});

test('карточка гостя: ошибка в одном поле — не меняется ничего; сменить ПИН без следа в журнале нельзя', () => {
  const e = setup();
  assert.throws(() => e.hall.addGuest({ name: 'Новый', login: 'new', referrer: 'нет-такого' }), code('NOT_FOUND'));
  assert.equal(e.hall.guests.list().length, 0, 'повтор не создаст второго');
  const g = e.hall.addGuest({ name: 'Азиз', login: 'aziz', pin: '1111' }, 'Кассир');
  assert.throws(() => e.hall.editGuest(g.id, { pin: '2222', creditLimit: 5000, referrer: 'нет-такого' }, 'Кассир'), code('NOT_FOUND'));
  assert.equal(e.hall.guests.verify('aziz', '1111').creditLimit, 0);
  e.hall.editGuest(g.id, { pin: '2222' }, 'Кассир');
  assert.equal(e.hall.guests.verify('aziz', '2222').id, g.id);
  assert.equal(e.hall.events().filter((x) => x.kind === 'guest.access').length, 1);
});

test('приведи друга: только нового гостя; номер, подходящий двоим, — не наугад', () => {
  const e = setup();
  e.hall.setReferralRules({ inviterBonus: 10_000, friendBonus: 5000 });
  const inviter = e.hall.addGuest({ name: 'Приглашающий', login: 'znak', phone: '+998901234567' });
  e.hall.addGuest({ name: 'Однофамилец', phone: '+998931234567' });
  const old = e.hall.addGuest({ name: 'Давний' });
  assert.throws(() => e.hall.setReferrerByText(old.id, '1234567'), code('AMBIGUOUS'));
  e.hall.topUpGuest(old.id, { payment: { cash: 5000 } });
  assert.throws(() => e.hall.setReferrerByText(old.id, 'znak'), code('NOT_NEW_GUEST'));
  const fresh = e.hall.addGuest({ name: 'Новый', referrer: '901234567' });
  e.hall.topUpGuest(fresh.id, { payment: { cash: 5000 } });
  assert.equal(e.hall.guests.get(inviter.id).bonus, 10_000);
});

test('пополнил, забрал деньги, бонус оставил — по кругу не выйдет: бонус сгорает в той же доле', () => {
  const e = setup();
  e.hall.setBonusTiers([{ from: 50_000, percent: 20 }]);
  const g = e.hall.addGuest({ name: 'Хитрый' });
  const has = () => [e.hall.guests.get(g.id).balance, e.hall.guests.get(g.id).bonus];
  e.hall.topUpGuest(g.id, { payment: { cash: 100_000 } });
  e.hall.payOutGuest(g.id, { amount: 50_000, method: 'cash' });
  assert.deepEqual(has(), [60_000, 10_000], 'забрал половину — сгорела половина');
  // Мелкими частями долю не обойти: она считается вверх
  e.hall.payOutGuest(g.id, { amount: 1, method: 'cash' });
  assert.deepEqual(has(), [59_998, 9999]);
  e.hall.payOutGuest(g.id, { amount: 49_999, method: 'cash' });
  assert.deepEqual(has(), [0, 0]);
  const shift = e.hall.currentShift()!;
  assert.deepEqual([shift.cash.net, shift.topups, shift.payouts, shift.bonuses], [0, 100_000, 100_000, 20_000], 'выдано — только деньги');
  assert.deepEqual(e.hall.guests.uploadQueue().slice(1).map((u) => [u.kind, u.amount, u.cash, u.bonus, u.balanceAfter]), [['refund', 50_000, 50_000, 0, 60_000], ['refund', 1, 1, 0, 59_998], ['refund', 49_999, 49_999, 0, 0]]);
});

test('вход гостя в долг: сессия не началась — долга не было', async () => {
  const e = setup();
  const pc = e.pc('ПК 1');
  const g = e.hall.addGuest({ name: 'Азиз', login: 'aziz', pin: '1234' });
  e.hall.editGuest(g.id, { creditLimit: 100_000 });
  e.link.meanwhile = () => {
    assert.equal(e.hall.guests.get(g.id).debt, 0, 'пока компьютер отвечает, долга ещё нет');
    throw new Error('связь');
  };
  await assert.rejects(e.hall.guestLogin(pc, 'aziz', '1234'), /связь/);
  assert.deepEqual([e.hall.guests.get(g.id).debt, e.hall.guests.ops(g.id).length], [0, 0]);
  await e.hall.guestLogin(pc, 'aziz', '1234');
  assert.deepEqual([e.hall.guests.get(g.id).debt, e.hall.guests.get(g.id).balance], [48_000, 0]);
});

test('бронь: компьютер ещё занят чужим — гость не виноват, бронь ждёт, пока освободится', async () => {
  const e = setup();
  const pc = e.pc('ПК 1');
  await e.hall.startSession({ pcId: pc, ...HOUR_PACK });
  const book = (from: number, to: number) => e.hall.createBooking({ pcIds: [pc], from: T0 + from * MIN, to: T0 + to * MIN, guestName: 'Бек', operator: 'Кассир' })[0].id;
  const [first, second] = [book(30, 120), book(200, 215)];
  const at = (min: number) => {
    e.clock.t = T0 + min * MIN;
    e.hall.tick();
    return e.hall.bookings.get(min < 200 ? first : second).status;
  };
  assert.equal(at(59), 'booked', 'сорок четыре минуты никто не пришёл — но сесть было некуда');
  assert.equal(at(74), 'booked', 'освободился в 60-ю минуту: ждём ещё пятнадцать');
  assert.equal(at(75), 'noshow');
  assert.equal(at(215), 'noshow', 'никем не занят — как прежде');
});

test('закрытый аккаунт не платит с баланса и в баре', () => {
  const e = setup();
  e.hall.bar.applyCatalog([{ id: 1, name: 'Кола', price: 10_000, category: '', trackStock: false, stock: 0 }]);
  const g = e.hall.addGuest({ name: 'Азиз' });
  e.hall.topUpGuest(g.id, { payment: { cash: 50_000 } });
  e.hall.editGuest(g.id, { active: false });
  const sell = (payment: { balance?: number; cash?: number }) => e.hall.bar.sell({ items: [{ productId: 1, qty: 1 }], payment, guestId: g.id, operator: 'Кассир' });
  assert.throws(() => sell({ balance: 10_000 }), code('GUEST_OFF'));
  assert.equal(sell({ cash: 10_000 }).total, 10_000);
});

test('сотрудники: кого пустили к кассе — в журнале; без своего администратора касса не остаётся', () => {
  const e = setup();
  const staff = new Staff(e.db, () => e.clock.t);
  const own = staff.create({ login: 'own', name: 'Свой', password: 'secret1', role: 'admin' });
  staff.saveCloud({ userId: 7, login: 'boss', name: 'С сайта', role: 'admin', version: '1' }, 'secret2');
  assert.throws(() => staff.update(own.id, { active: false }), code('LAST_ADMIN'));
  staff.dropCloud();
  assert.equal(staff.login('own', 'secret1').staff.role, 'admin', 'отключили сайт — свой администратор входит');
  const second = staff.create({ login: 'two', name: 'Второй', password: 'secret3', role: 'operator' }, 'Свой');
  staff.update(second.id, { role: 'admin', password: 'secret4' }, 'Свой');
  for (let i = 0; i < 5; i++) assert.throws(() => staff.login('two', 'мимо'), code('BAD_CREDENTIALS'));
  assert.deepEqual(e.hall.events().filter((x) => x.kind.startsWith('staff.')).map((x) => [x.kind, x.operator]), [['staff.locked', ''], ['staff.update', 'Свой'], ['staff.add', 'Свой'], ['staff.add', '']]);
});

test('число обрывов на карте — те же, что в истории: выключенный на ночь компьютер — не плохой кабель', () => {
  const e = setup();
  const pc = e.pc('ПК 1');
  const gone = (min: number, guest?: string) => {
    e.hall.links.lost(pc, e.clock.t, false, guest);
    e.clock.t += min * MIN;
    e.hall.links.back(pc);
  };
  gone(60);
  gone(1);
  gone(60, 'Азиз');
  assert.equal(e.hall.snapshot()[0].drops, 2);
  assert.equal(e.hall.links.history(1).worst[0].drops, 2);
});
