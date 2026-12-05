import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanName, detectMime } from './files.detect.js';

test('тип файла — по содержимому: JPEG, PNG, WebP, PDF; всё остальное — нет', () => {
  const pad = Buffer.alloc(200, 7);
  assert.equal(detectMime(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), pad])), 'image/jpeg');
  assert.equal(detectMime(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pad])), 'image/png');
  assert.equal(detectMime(Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBP'), pad])), 'image/webp');
  assert.equal(detectMime(Buffer.concat([Buffer.from('%PDF-1.7\n'), pad])), 'application/pdf');
  assert.equal(detectMime(Buffer.from('<html><script>alert(1)</script></html>'.padEnd(200, ' '))), null);
  assert.equal(detectMime(Buffer.concat([Buffer.from('MZ'), pad])), null);
  assert.equal(detectMime(Buffer.alloc(2)), null);
});

test('имя файла для показа: без путей и управляющих знаков', () => {
  assert.equal(cleanName(encodeURIComponent('Фото передней части.jpg'), 'x'), 'Фото передней части.jpg');
  assert.equal(cleanName('../../etc/passwd', 'x'), '.._.._etc_passwd');
  assert.equal(cleanName('a\u0000b\nc.png', 'x'), 'abc.png');
  assert.equal(cleanName('', 'файл.jpg'), 'файл.jpg');
  assert.equal(cleanName(undefined, 'файл.jpg'), 'файл.jpg');
  assert.equal(cleanName('я'.repeat(300), 'x').length, 120);
  assert.equal(cleanName('%E0%A4%A', 'x'), '%E0%A4%A');
});

test('склад Supabase: запрос с ключом сервиса, адрес бакета и ключа, чужой ключ не принимается', async () => {
  Object.assign(process.env, {
    DATABASE_URL: 'postgresql://x:x@localhost:1/x',
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    SUPABASE_URL: 'https://example.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key-for-test',
    FILES_DRIVER: 'supabase',
    FILES_BUCKET: 'tillo-files',
  });
  const { getStore } = await import('./files.store.js');
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; size: number }> = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, size: (init.body as Uint8Array | undefined)?.length ?? 0 });
    return new Response(init.method === 'POST' ? '{}' : 'байты', { status: 200 });
  }) as typeof fetch;
  try {
    const key = 'b1/expertise_case/7/123e4567-e89b-12d3-a456-426614174000.jpg';
    const store = getStore();
    await store.put(key, Buffer.alloc(300, 1), 'image/jpeg');
    assert.equal(calls[0].url, `https://example.supabase.co/storage/v1/object/tillo-files/${key}`);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].headers.Authorization, 'Bearer service-key-for-test');
    assert.equal(calls[0].headers['Content-Type'], 'image/jpeg');
    assert.equal(calls[0].headers.apikey, 'service-key-for-test');
    assert.equal(calls[0].headers['x-upsert'], 'false');
    assert.equal(calls[0].size, 300);
    assert.equal((await store.get(key)).toString('utf8'), 'байты');
    // Ключ строит только сервер: выйти из папки или подсунуть чужой путь нельзя
    await assert.rejects(store.put('../b2/x.jpg', Buffer.alloc(300), 'image/jpeg'), /Недопустимый ключ/);
    await assert.rejects(store.get('b1/expertise_case/7/../../b2/other.jpg'), /Недопустимый ключ/);
    // Склад ответил ошибкой — загрузка не считается выполненной
    globalThis.fetch = (async () => new Response('', { status: 500 })) as typeof fetch;
    await assert.rejects(store.put(key.replace('4000', '4001'), Buffer.alloc(300), 'image/jpeg'), /запись не удалась/);
  } finally {
    globalThis.fetch = real;
  }
});
