import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Модули читают настройки сервера при загрузке; к базе эти проверки не ходят
process.env.DATABASE_URL ??= 'postgresql://unused@localhost/unused';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

test('файлы экрана: страницы, ассеты, «не найдено» и часть файла за его концом', async (t) => {
  const { createFallback } = await import('./fallback.js');
  const dir = mkdtempSync(join(tmpdir(), 'tillo-public-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Tillo</title>');
  writeFileSync(join(dir, 'assets', 'app-1.js'), 'console.log(1)');
  writeFileSync(join(dir, 'logo.png'), 'png');
  const server = createServer(createFallback(dir));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Страница экрана — index.html без кэша, ассет — надолго, неизвестный адрес API — JSON 404
  const page = await fetch(`${base}/sessions`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.match(await page.text(), /Tillo/);
  const asset = await fetch(`${base}/assets/app-1.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('cache-control') ?? '', /immutable/);
  assert.equal((await fetch(`${base}/assets/nope.js`)).status, 404);
  const api = await fetch(`${base}/api/zzz`);
  assert.equal(api.status, 404);
  assert.deepEqual(await api.json(), { error: 'Not found' });

  // Обычная часть файла — 206; часть за концом файла — 416 с Content-Range, а не 500 (и не сообщение о сбое)
  const part = await fetch(`${base}/logo.png`, { headers: { Range: 'bytes=0-1' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'pn');
  for (const path of ['/', '/logo.png', '/sessions']) {
    const r = await fetch(`${base}${path}`, { headers: { Range: 'bytes=999999999-' } });
    assert.equal(r.status, 416, path);
    assert.match(r.headers.get('content-range') ?? '', /^bytes \*\/\d+$/, path);
    assert.match(r.headers.get('content-type') ?? '', /^application\/json/, path);
    assert.ok((await r.json()).error, path);
  }
});
