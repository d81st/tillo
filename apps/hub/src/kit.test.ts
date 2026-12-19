import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { MODULES_DIR } from './paths.js';

/** Все исходники модулей (без собранного и без зависимостей) */
function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p));
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Помощники адресов, которые набор модуля отдаёт только для API установленных приложений (касса ПК-зала) */
const DEVICE_ONLY = ['withDefaults', 'NativeRoutes', 'parseBody', 'parseId', 'requestOrigin', 'FastifyRequest'];

test('набор модуля: адреса по-старому — только в файлах *.device.ts (API установленных приложений), остальное — функции', () => {
  const bad: string[] = [];
  for (const f of files(MODULES_DIR)) {
    if (f.endsWith('.device.ts')) continue;
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'@hub\/kit'/g)) {
      const names = m[1].split(',').map((n) => n.replace(/^\s*type\s+/, '').trim().split(/\s+as\s+/)[0]);
      for (const n of names) if (DEVICE_ONLY.includes(n)) bad.push(`${relative(MODULES_DIR, f)}: ${n}`);
    }
  }
  assert.deepEqual(bad, [], `модулю — серверные функции (fn); адреса — только для установленных приложений, в *.device.ts:\n${bad.join('\n')}`);
});
