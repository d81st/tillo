import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, test } from 'node:test';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';
import { License, signedText } from './license.js';

const DAY = 86_400_000;
const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pub = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();

/** Как сервер сайта: подписывает ровно ту строку, что уходит кассе */
function issue(at: number, o: { pcs?: number; state?: string; days?: number; app?: number; key?: typeof keys.privateKey } = {}) {
  const payload = JSON.stringify({ v: 1, businessId: 7, app: o.app ?? 3, pcs: o.pcs ?? 40, issuedAt: new Date(at).toISOString(), until: new Date(at + (o.days ?? 7) * DAY).toISOString(), state: o.state ?? 'paid' });
  const signature = sign('sha256', Buffer.from(signedText(payload)), { key: o.key ?? keys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
  return { payload, signature };
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as HallError).code;
  }
  return 'OK';
};

describe('лицензия кассы', () => {
  const setup = (key = pub) => {
    const clock = { t: Date.UTC(2026, 11, 7, 12) };
    const db = new Db(':memory:');
    // Касса подключена к сайту; отключённую проверяет сверка с Rust (core/cases/cloud.test.ts)
    db.run(`INSERT INTO settings (key, value) VALUES ('cloud.key', 'x')`);
    return { clock, db, lic: new License(db, () => clock.t, key) };
  };

  test('без ключа проверки или без лицензии касса работает как раньше', () => {
    assert.equal(setup('').lic.status().state, 'off');
    const { lic } = setup();
    assert.equal(lic.status().state, 'none');
    lic.assertCanSell();
    lic.assertPcCount(500);
  });

  test('принятая лицензия: срок, предупреждение за два дня, конец — новые сессии не продаются', () => {
    const { clock, lic } = setup();
    const l = issue(clock.t);
    assert.equal(lic.apply(l.payload, l.signature, 3).state, 'ok');
    assert.equal(lic.status().pcs, 40);
    clock.t += 4 * DAY;
    assert.equal(lic.status().state, 'ok');
    clock.t += 2 * DAY;
    assert.equal(lic.status().state, 'warn', 'за сутки до конца — предупреждение');
    lic.assertCanSell();
    clock.t += 2 * DAY;
    assert.equal(lic.status().state, 'expired');
    assert.equal(code(() => lic.assertCanSell()), 'LICENSE_EXPIRED');
    // Продлили — снова можно
    const next = issue(clock.t);
    assert.equal(lic.apply(next.payload, next.signature, 3).state, 'ok');
    lic.assertCanSell();
  });

  test('подделка не проходит: чужая подпись, правка записи, другое приложение, повтор старой лицензии', () => {
    const { clock, lic } = setup();
    const forged = issue(clock.t, { key: other.privateKey });
    assert.equal(code(() => lic.apply(forged.payload, forged.signature)), 'LICENSE_BAD');
    const real = issue(clock.t, { pcs: 10 });
    assert.equal(code(() => lic.apply(real.payload.replace('"pcs":10', '"pcs":999'), real.signature)), 'LICENSE_BAD', 'правка числа компьютеров ломает подпись');
    assert.equal(code(() => lic.apply(real.payload, real.signature, 99)), 'LICENSE_BAD', 'лицензия другого приложения');
    assert.equal(lic.status().state, 'none');
    // Принята новая, затем кто-то подсовывает старую (с более длинным сроком или «хорошую» вместо «истёкшей»)
    const expired = issue(clock.t + DAY, { state: 'expired', days: -2 });
    const goodOld = issue(clock.t, { days: 30 });
    lic.apply(goodOld.payload, goodOld.signature, 3);
    lic.apply(expired.payload, expired.signature, 3);
    assert.equal(lic.status().state, 'expired', 'сервер сказал «подписка закончилась»');
    assert.equal(code(() => lic.apply(goodOld.payload, goodOld.signature, 3)), 'LICENSE_OLD', 'вернуть старую хорошую лицензию нельзя');
    assert.equal(lic.status().state, 'expired');
  });

  test('правка сохранённой лицензии в базе и перевод часов назад не помогают', () => {
    const { clock, db, lic } = setup();
    const l = issue(clock.t, { days: 7 });
    lic.apply(l.payload, l.signature, 3);
    // Правят запись прямо в базе: подпись не сходится — лицензия «не прошла проверку»
    const stored = JSON.parse(db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'license'`)!.value);
    stored.payload = stored.payload.replace(/"until":"[^"]+"/, '"until":"2099-01-01T00:00:00.000Z"');
    db.run(`UPDATE settings SET value = ? WHERE key = 'license'`, JSON.stringify(stored));
    assert.equal(lic.status().state, 'none');
    // Часы переведены назад после истечения срока: касса помнит самое позднее виденное время
    const { clock: c2, lic: l2 } = setup();
    const x = issue(c2.t, { days: 7 });
    l2.apply(x.payload, x.signature, 3);
    c2.t += 8 * DAY;
    l2.touch();
    assert.equal(l2.status().state, 'expired');
    c2.t -= 6 * DAY;
    assert.equal(l2.status().state, 'expired', 'перевели часы назад — срок не вернулся');
  });

  test('число компьютеров ограничено лицензией; идущее в зале при этом не трогается', () => {
    const clock = { t: Date.UTC(2026, 11, 7, 12) };
    const hall = new Hall(new Db(':memory:'), { now: () => clock.t, licenseKey: pub });
    const l = issue(clock.t, { pcs: 2 });
    hall.license.apply(l.payload, l.signature, 3);
    hall.addPc({ name: 'ПК 1' });
    hall.addPc({ name: 'ПК 2' });
    assert.equal(code(() => hall.addPc({ name: 'ПК 3' })), 'LICENSE_PCS');
    assert.equal(code(() => hall.importPcs('ПК 3;General')), 'LICENSE_PCS');
    assert.equal(hall.snapshot().length, 2);
    // Лицензия закончилась: продавать новое нельзя
    clock.t += 9 * DAY;
    hall.setTariff({ hourlyRate: 12_000 });
  });

  test('закончилась лицензия — продажа и вход гостя отклоняются понятной ошибкой', async () => {
    const clock = { t: Date.UTC(2026, 11, 7, 12) };
    const hall = new Hall(new Db(':memory:'), { now: () => clock.t, licenseKey: pub });
    hall.setTariff({ hourlyRate: 12_000 });
    hall.openShift({ cashStart: 0, operator: 'К' });
    const pc = hall.addPc({ name: 'ПК 1' });
    const l = issue(clock.t);
    hall.license.apply(l.payload, l.signature, 3);
    clock.t += 8 * DAY;
    await assert.rejects(
      hall.startSession({ pcId: pc.id, guestName: 'Тимур', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 } }),
      (e: HallError) => e.code === 'LICENSE_EXPIRED' && /новые сессии не продаются/.test(e.message),
    );
  });
});
