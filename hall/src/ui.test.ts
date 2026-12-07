import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, describe, test } from 'node:test';
import { AgentHub } from './agents.js';
import { createHallServer } from './api.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { Staff } from './staff.js';

/** Экран кассы из памяти (касса одним файлом TilloKassa.exe) */
describe('экран кассы из памяти', () => {
  const files: Record<string, string> = { 'index.html': '<div id="root"></div>', 'assets/app.js': 'console.log("x");'.repeat(300), 'assets/a.woff2': 'font' };
  const db = new Db(':memory:');
  const hall = new Hall(db);
  const hub = new AgentHub(hall);
  const server = createHallServer({ hall, hub, staff: new Staff(db), ui: (n) => (n in files ? Buffer.from(files[n]) : null) });
  let base = '';
  after(async () => {
    await hub.close();
    db.close();
    server.close();
  });

  test('главная страница, ресурсы, сжатие, неизвестный адрес — главная страница, выхода за пределы нет', async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('cache-control'), 'no-cache');
    assert.match(await home.text(), /id="root"/);
    // Большой скрипт отдаётся сжатым, если клиент умеет; fetch сам распаковывает — смотрим заголовок
    const js = await fetch(base + '/assets/app.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(js.headers.get('content-encoding'), 'gzip');
    assert.match(js.headers.get('cache-control') ?? '', /immutable/);
    assert.equal(await js.text(), files['assets/app.js']);
    const raw = await fetch(base + '/assets/app.js', { headers: { 'Accept-Encoding': 'identity' } });
    assert.equal(raw.headers.get('content-encoding'), null);
    assert.equal((await fetch(base + '/assets/a.woff2')).headers.get('content-type'), 'font/woff2');
    // Неизвестный адрес и попытка выйти за пределы — главная страница (экран сам разберёт адрес)
    for (const p of ['/nothing/here', '/../../etc/passwd', '/%2e%2e/secret', '/assets/%00x']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, p);
      assert.match(await r.text(), /id="root"/, p);
    }
  });
});
