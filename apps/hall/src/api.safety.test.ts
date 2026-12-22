import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { AgentHub } from './agents.js';
import { createHallServer } from './api.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { Staff } from './staff.js';

/** В сети зала сидят гости, а в браузере на компьютере кассы открывают и другие сайты (учебник, глава 51) */

describe('адреса кассы: чужие', () => {
  const db = new Db(':memory:');
  const hall = new Hall(db);
  const hub = new AgentHub(hall);
  const staff = new Staff(db);
  const server = createHallServer({ hall, hub, staff });
  let port = 0;
  before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  after(() => hub.close());

  test('неразборчивый адрес — отказ, касса работает дальше', async () => {
    for (const path of ['//', 'http://[', '/%', '/api/pc-update/%', '/%00', '///..//']) {
      const line = await new Promise<string>((resolve, reject) => {
        const s = connect(port, '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\nHost: a\r\nX-Pc-Key: ${'x'.repeat(43)}\r\n\r\n`));
        s.on('data', (d) => (s.destroy(), resolve(String(d).split('\r\n')[0])));
        s.on('error', reject);
        s.on('close', () => reject(new Error(`${path}: нет ответа`)));
      });
      assert.match(line, /^HTTP\/1\.1 4\d\d/, path);
    }
  });

  const setup = (headers: Record<string, string>) =>
    new Promise<number>((resolve) => {
      const req = request({ port, host: '127.0.0.1', method: 'POST', path: '/api/setup', headers }, (r) => resolve(r.statusCode!));
      req.end(JSON.stringify({ clubName: 'Клуб', login: 'boss', name: 'Шахзод', password: '123456' }));
    });

  test('первая настройка: чужой сайт в браузере на компьютере кассы администратором не станет', async () => {
    const own = `localhost:${port}`;
    assert.equal(await setup({ host: own, origin: 'https://evil.example', 'content-type': 'text/plain' }), 403);
    assert.equal(await setup({ host: 'evil.example', origin: 'http://evil.example' }), 403, 'адрес сайта подменили на 127.0.0.1');
    assert.equal(staff.isEmpty(), true);
    assert.equal(await setup({ host: own, origin: `http://${own}` }), 200);
  });

  test('список компьютеров на 40 000 знаков кириллицей проходит целиком', async () => {
    const { token } = (staff.create({ login: 'big', name: 'Б', password: '123456', role: 'admin' }), staff.login('big', '123456'));
    const send = (text: string) => fetch(`http://127.0.0.1:${port}/api/pcs/import`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ text, dryRun: true }) });
    assert.equal((await send('я'.repeat(40_000))).status, 200);
    assert.equal((await send('я'.repeat(40_001))).status, 400);
  });

  test('журнал: кассир без права на выручку не видит, сколько должно было быть в кассе', async () => {
    hall.openShift({ cashStart: 500_000, operator: 'К' });
    hall.closeShift({ cashCounted: 1000, operator: 'К' });
    const read = async (role: 'admin' | 'operator') => {
      staff.create({ login: `u-${role}`, name: role, password: '123456', role });
      const { token } = staff.login(`u-${role}`, '123456');
      const list = (await (await fetch(`http://127.0.0.1:${port}/api/journal`, { headers: { authorization: `Bearer ${token}` } })).json()) as Array<{ kind: string; data: object }>;
      return list.find((e) => e.kind === 'shift.close')!.data;
    };
    assert.deepEqual(await read('operator'), { cashCounted: 1000, moneyHidden: true });
    assert.deepEqual(await read('admin'), { cashCounted: 1000, cashExpected: 500_000, discrepancy: -499_000 });
  });
});
