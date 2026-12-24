import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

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

test('код и стили отдаются готовыми: байты ответа — это файл .br или .gz со сборки, а не сжатие на лету', async (t) => {
  const { createFallback } = await import('./fallback.js');
  const dir = mkdtempSync(join(tmpdir(), 'tillo-pressed-'));
  mkdirSync(join(dir, 'assets'));
  const code = Buffer.from('export const касса = 1;\n'.repeat(400));
  // «Подпись» готовой копии: сжатие на лету дало бы другие байты
  const [br, gz] = [brotliCompressSync(code), gzipSync(code, { level: 1 })];
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Tillo</title>');
  writeFileSync(join(dir, 'assets', 'app-1.js'), code);
  writeFileSync(join(dir, 'assets', 'app-1.js.br'), br);
  writeFileSync(join(dir, 'assets', 'app-1.js.gz'), gz);
  writeFileSync(join(dir, 'assets', 'plain.js'), 'console.log(1)');
  const server = createServer(createFallback(dir));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Не fetch: он сам распаковывает ответ
  const raw = (path: string, headers: Record<string, string>) =>
    new Promise<{ r: IncomingMessage; body: Buffer }>((ok, no) => {
      get(`${base}${path}`, { headers }, (r) => {
        const parts: Buffer[] = [];
        r.on('data', (d: Buffer) => parts.push(d)).on('end', () => ok({ r, body: Buffer.concat(parts) }));
      }).on('error', no);
    });

  for (const [accept, coding, bytes] of [['gzip, deflate, br, zstd', 'br', br], ['gzip', 'gzip', gz], ['br;q=0, gzip', 'gzip', gz], ['identity', undefined, code]] as const) {
    const { r, body } = await raw('/assets/app-1.js', { 'accept-encoding': accept });
    assert.equal(r.headers['content-encoding'], coding, accept);
    assert.ok(body.equals(bytes), `${accept}: байты готового файла`);
    assert.match(String(r.headers['content-type']), /javascript/, accept);
    assert.match(String(r.headers['cache-control']), /immutable/, accept);
    assert.match(String(r.headers.vary), /Accept-Encoding/i, accept);
  }
  const { r: first } = await raw('/assets/app-1.js', { 'accept-encoding': 'br' });
  const { r: again } = await raw('/assets/app-1.js', { 'accept-encoding': 'br', 'if-none-match': String(first.headers.etag) });
  assert.equal(again.statusCode, 304);
  // Ошибка — обычный JSON без пометки «сжато»; файла без копии и чужого адреса это не касается
  const { r: beyond, body } = await raw('/assets/app-1.js', { 'accept-encoding': 'br', range: 'bytes=999999999-' });
  assert.deepEqual([beyond.statusCode, beyond.headers['content-encoding'], !!JSON.parse(body.toString()).error], [416, undefined, true]);
  assert.equal((await raw('/assets/plain.js', { 'accept-encoding': 'br' })).body.toString(), 'console.log(1)');
  assert.equal((await raw('/assets/nope.js', { 'accept-encoding': 'br' })).r.statusCode, 404);
});

test('встроенный в index.html код разрешён по отпечатку, без общего послабления', async (t) => {
  const { inlineScripts } = await import('./shared.js');
  const dir = mkdtempSync(join(tmpdir(), 'tillo-inline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(inlineScripts(dir), [], 'экраны не собраны');
  writeFileSync(join(dir, 'index.html'), '<script>a()</script><script type="module" src="/assets/x.js"></script>');
  assert.deepEqual(inlineScripts(dir), [`'sha256-${createHash('sha256').update('a()').digest('base64')}'`]);
});
