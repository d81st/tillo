import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listMigrations, MIGRATIONS_DIR } from './migrate.js';

function tree(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'tillo-mig-'));
  for (const [path, sql] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), sql);
  }
  return { core: join(root, 'db/migrations'), industries: join(root, 'industries') };
}

test('миграции ядра и модулей — одним списком по общим номерам', () => {
  const roots = tree({
    'db/migrations/001_base.sql': 'SELECT 1',
    'db/migrations/003_core_more.sql': 'SELECT 3',
    'industries/salon/migrations/002_salon_first.sql': 'SELECT 2',
    'industries/club/sessions/migrations/004_club_next.sql': 'SELECT 4',
    'industries/club/sessions/migrations/README.md': 'не миграция',
  });
  const list = listMigrations(roots);
  assert.deepEqual(
    list.map((m) => [m.name, m.where]),
    [
      ['001_base.sql', 'ядро'],
      ['002_salon_first.sql', 'salon'],
      ['003_core_more.sql', 'ядро'],
      ['004_club_next.sql', 'club/sessions'],
    ],
  );
});

test('один номер в ядре и в модуле — ошибка с подсказкой, а не случайный порядок', () => {
  const roots = tree({
    'db/migrations/005_core.sql': 'SELECT 1',
    'industries/hotel/migrations/005_hotel.sql': 'SELECT 2',
  });
  assert.throws(() => listMigrations(roots), /одним номером 5.*hotel\/005_hotel\.sql/);
});

test('настоящие миграции: прошлые 001…092 на месте, номера не повторяются, порядок — по номерам', () => {
  const list = listMigrations();
  const nums = list.map((m) => Number(m.name.split('_')[0]));
  // Ни один номер не пропал (часть лежит в папках модулей — ПК-зал), порядок по номерам, повторов нет
  for (let n = 1; n <= 92; n++) assert.ok(nums.includes(n), `нет миграции ${String(n).padStart(3, '0')}`);
  assert.equal(list[0].name, '001_base.sql');
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
  assert.equal(new Set(nums).size, nums.length);
  assert.ok(list.filter((m) => m.where === 'ядро').length >= 70, MIGRATIONS_DIR);
  // Миграции ПК-зала — в папке модуля
  assert.deepEqual(
    list.filter((m) => m.where === 'pchall').map((m) => m.name.slice(0, 3)),
    ['058', '066', '068', '072', '073', '074', '077', '090', '091'],
  );
});
