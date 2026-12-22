import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startShow, SHOW_LOGINS, type Show } from './show.js';

/** Режим показа (TilloKassa.exe --demo): владельцу клуба показывают живую кассу — пустых разделов в ней быть не должно */
describe('показ кассы', () => {
  let show: Show;
  before(async () => {
    show = await startShow({ port: 0, host: '127.0.0.1', demo: true });
  });
  after(() => show.stop());
  const call = async (path: string, token?: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${show.port}/api${path}`, { method: body ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return r.json() as Promise<any>;
  };

  test('экран входа знает, что это показ, и входит одной кнопкой', async () => {
    const status = await call('/status');
    assert.deepEqual(status.demo.logins, SHOW_LOGINS);
    for (const l of SHOW_LOGINS) assert.ok((await call('/login', undefined, { login: l.login, password: l.password })).token, l.login);
  });

  test('заполнены зал, бар, брони, смена и прошлые смены; деньги сходятся', async () => {
    const { token } = await call('/login', undefined, SHOW_LOGINS[1]);
    const hall = await call('/hall', token);
    assert.equal(hall.demo, true);
    assert.equal(hall.cloud, null);
    assert.equal(hall.pcs.length, 40);
    assert.ok(hall.pcs.filter((p: any) => p.session).length >= 15);
    assert.ok(hall.pcs.filter((p: any) => p.status === 'free').length >= 8);
    assert.ok(show.hall.bar.products().length >= 8);
    assert.equal(hall.shift.bar.count, 3);
    assert.equal(hall.shift.cashExpected, hall.shift.cashStart + hall.shift.cash.net);
    const past = (await call('/shifts', token)).filter((s: any) => s.status === 'closed');
    assert.deepEqual(past.map((s: any) => [s.discrepancy, s.collected]), [[0, 200_000], [-12_000, 0]]);
    assert.ok(past.every((s: any) => s.sessionsStarted >= 12 && s.cash.net > 0));
    assert.ok(show.hall.bookings.list(Date.now(), Date.now() + 48 * 3_600_000).length >= 9);
  });
});
