import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { afterEach, describe, test } from 'node:test';
import { Cloud, type CloudOptions } from './cloud.js';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';
import { signedText } from './license.js';
import { fakeSite, licenseKeys, type Site } from './site.fake.js';
import { Staff } from './staff.js';

/** Сайт отвечает не так, как хотелось бы: одна беда не должна останавливать остальной обмен (учебник, глава 54) */

const MIN = 60_000;
const DAY = 86_400_000;
const KEY = 'key-'.padEnd(43, 'a');
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function linked(opts: CloudOptions = {}) {
  const clock = { t: Date.UTC(2026, 11, 22, 9) };
  const site: Site = await fakeSite(() => clock.t);
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: 300, licenseKey: licenseKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString() });
  hall.attach({ isOnline: () => true, push: async () => true, drop: () => {} });
  hall.setTariff({ hourlyRate: 12_000 });
  const pc = hall.addPc({ name: 'ПК 1', zone: '' }).id;
  hall.openShift({ cashStart: 0, operator: 'Дильшод' });
  const staff = new Staff(db, () => clock.t);
  const cloud = new Cloud(db, hall, { url: site.url, machine: 'KASSA', heartbeatMs: 0, creditEveryMs: 0, licenseEveryMs: 0, timeoutMs: 2000, live: false, ...opts });
  cloud.attachStaff(staff);
  cleanup.push(() => site.close(), async () => db.close(), () => cloud.stop());
  site.codes.set('111111', KEY);
  await cloud.pair('111111');
  const play = async () => {
    const s = await hall.startSession({ pcId: pc, purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Дильшод' });
    clock.t += 60 * MIN;
    hall.tick();
    return s;
  };
  return { clock, site, db, hall, staff, cloud, play };
}
const license = (at: number) => {
  const payload = JSON.stringify({ v: 1, businessId: 7, app: 1, pcs: 40, issuedAt: new Date(at).toISOString(), until: new Date(at + 7 * DAY).toISOString(), state: 'paid' });
  return { payload, signature: sign('sha256', Buffer.from(signedText(payload)), { key: licenseKeys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') };
};

describe('обмен с сайтом: одна беда не останавливает остальное', () => {
  test('касса не приняла прайс — лицензия продлевается, сотрудники и сессии доходят', async () => {
    const { site, hall, cloud, clock, play } = await linked();
    // Прайс, который касса отвергает: тарифа без цены не бывает
    site.prices = { version: 5, tariffs: [{ zone: '', hourlyRate: -1, bands: [] }], packages: [] };
    site.license = license(clock.t);
    site.staff.set('new', { password: 'x', userId: 9, name: 'Новый', role: 'operator', version: '1' });
    await play();
    const st = await cloud.sync(true);
    assert.match(st.lastError ?? '', /Цены с сайта не применились/);
    assert.equal(hall.license.status().state, 'ok', 'иначе через неделю касса перестала бы продавать');
    assert.ok(site.calls.includes('GET /staff'), 'уволенного касса должна перестать пускать');
    assert.equal(site.sessions.size, 1);
  });

  test('сайт не помнит заявку на оплату (её создавал прежний бизнес) — очередь сессий идёт дальше', async () => {
    const { site, hall, cloud, clock, play } = await linked();
    const guest = hall.guests.add({ name: 'Бек' });
    await cloud.createOnlineTopup(guest.id, 20_000, 'К');
    site.online.clear();
    clock.t += 20 * MIN;
    await play();
    for (let i = 0; i < 3; i++) await cloud.sync(true);
    assert.equal(site.sessions.size, 1, 'деньги клуба не доходили бы до сайта никогда');
    assert.equal(hall.waitingOnlineTopups().length, 0, 'ждать такую заявку больше незачем');
  });

  test('один адрес сайта сломан — остальное доходит, причина видна', async () => {
    const { site, hall, cloud, play } = await linked();
    await play();
    hall.guests.add({ name: 'Бек' });
    hall.topUpGuest(1, { payment: { cash: 5000 }, operator: 'К' });
    site.broken.set('/topups', 500);
    const st = await cloud.sync(true);
    assert.match(st.lastError ?? '', /Поломка 500/);
    assert.deepEqual([site.sessions.size, site.topups.size, st.pending], [1, 0, 1]);
    assert.equal(site.statuses.size, 1, 'касса на сайте — на связи');
  });

  test('отклонённая смена видна кассиру и уходит повторно', async () => {
    const { site, hall, cloud } = await linked();
    hall.closeShift({ cashCounted: 0, operator: 'Дильшод' });
    const [shift] = hall.shiftUploadQueue(10);
    site.reject.set(shift.extId, 'Смена из будущего');
    assert.equal(cloud.status().pending, 1, 'смена ждёт отправки');
    const st = await cloud.sync(true);
    assert.deepEqual([st.pending, st.rejected], [0, 1]);
    site.reject.clear();
    hall.retryRejected();
    await cloud.sync(true);
    assert.equal(site.shifts.size, 1);
  });

  test('подключили к другому бизнесу, пока шёл прежний обмен, — новый сайт получает компьютеры', async () => {
    const { site, hall, cloud } = await linked();
    hall.addPc({ name: 'ПК 2', zone: '' });
    site.slowMs = 150;
    const old = cloud.sync(true);
    await new Promise((r) => setTimeout(r, 30));
    site.codes.set('222222', 'key-'.padEnd(43, 'b'));
    site.slowMs = 0;
    await cloud.pair('222222');
    await old;
    await cloud.sync(true);
    const fresh = site.heard.filter((c) => c.key.endsWith('b')).map((c) => c.call);
    assert.ok(fresh.includes('PUT /pcs') && fresh.includes('POST /heartbeat'), fresh.join(', '));
  });

  test('прежний ключ отозван, а ответ пришёл после нового подключения — новый ключ цел', async () => {
    const { site, cloud } = await linked();
    site.keys.delete(KEY);
    site.slowMs = 150;
    const old = cloud.sync(true);
    await new Promise((r) => setTimeout(r, 30));
    site.slowMs = 0;
    site.codes.set('222222', 'key-'.padEnd(43, 'b'));
    const st = await cloud.pair('222222');
    await old;
    assert.deepEqual([cloud.linked, cloud.status().revoked, st.linked], [true, false, true]);
  });

  test('часы кассы однажды ушли на годы вперёд — после исправления новая лицензия снова действует', async () => {
    const { site, hall, cloud, clock } = await linked();
    site.license = license(clock.t);
    await cloud.sync(true);
    const real = clock.t;
    clock.t = real + 3000 * DAY;
    hall.tick();
    clock.t = real + 2 * 60 * MIN;
    assert.equal(hall.license.status().state, 'expired');
    site.license = license(clock.t);
    await cloud.sync(true);
    assert.equal(hall.license.status().state, 'ok', 'иначе касса не продавала бы никогда');
  });

  test('сайт отказал на вопрос о заявке — экран кассы получает причину, а не «ошибку сервера»', async () => {
    const { site, hall, cloud } = await linked();
    const guest = hall.guests.add({ name: 'Бек' });
    const t = await cloud.createOnlineTopup(guest.id, 20_000, 'К');
    site.broken.set(`/online-topups/${t.id}`, 500);
    await cloud.checkOnlineTopup(t.id).then((v) => assert.equal(v.status, 'pending'), (e) => assert.ok(e instanceof HallError, String(e)));
  });
});
