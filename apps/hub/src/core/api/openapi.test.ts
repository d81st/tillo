import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** На ответы API опираются чужие сайты: поменялся вход или ответ функции — это должно быть видно в git diff, а не узнаться от клиента */
test('описание API совпадает с кодом', () => {
  const hub = join(fileURLToPath(import.meta.url), '../../../..');
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/openapi.mjs', '--check'], { cwd: hub, encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://none', JWT_SECRET: 'x'.repeat(40) } });
  assert.equal(r.status, 0, r.stderr);
});
