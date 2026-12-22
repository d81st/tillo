import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Db } from './db.js';
import { Hall } from './hall.js';

/** Хранилище системы подменяется переменной только на Linux; на Windows его читает та же функция Node.js */
test('касса верит сертификату из хранилища системы — как браузер на том же компьютере', { skip: process.platform !== 'linux' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tillo-trust-'));
  const { tls } = new Hall(new Db(':memory:'), { licenseKey: '' });
  writeFileSync(join(dir, 'system.pem'), tls.cert);
  const server = createServer(tls, (_req, res) => res.end('ок'));
  await new Promise<void>((r) => server.listen(0, 'localhost', r));
  const url = `https://localhost:${(server.address() as AddressInfo).port}`;
  const module = fileURLToPath(new URL('./trust.ts', import.meta.url));
  const run = async (trust: boolean) => {
    const code = `${trust ? `import { trustSystem } from ${JSON.stringify(module)}; trustSystem();` : ''} fetch(${JSON.stringify(url)}).then(() => console.log('да'), () => console.log('нет'));`;
    const env = { PATH: process.env.PATH, SSL_CERT_FILE: join(dir, 'system.pem') };
    return (await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { env, cwd: fileURLToPath(new URL('..', import.meta.url)) })).stdout.trim();
  };
  try {
    assert.deepEqual([await run(false), await run(true)], ['нет', 'да']);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
