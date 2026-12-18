import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { attachLog, LOG_LIMIT, resolveHome } from './home.js';

/** Установленная касса: база, копии и журнал — в папке --home; без неё — как раньше */

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'tillo-home-'));
  dirs.push(d);
  return d;
};

test('без --home: HALL_DB и HALL_BACKUP_DIR или hall.db в текущей папке, журнала нет', () => {
  assert.deepEqual(resolveHome(['node', 'main.ts'], {}), { dbPath: resolve('hall.db'), backupDir: resolve('backups'), logFile: null });
  const h = resolveHome(['node', 'main.ts'], { HALL_DB: '/data/x.db' });
  assert.equal(h.dbPath, resolve('/data/x.db'));
  assert.equal(h.backupDir, resolve('/data/backups'));
});

test('с --home: всё в папке кассы, копии — где выбрали при установке', () => {
  const dir = tmp();
  const argv = ['node', 'kassa.mjs', '--watch', '--home', dir];
  assert.deepEqual(resolveHome(argv, {}), { dbPath: join(dir, 'hall.db'), backupDir: join(dir, 'backups'), logFile: join(dir, 'kassa.log') });
  writeFileSync(join(dir, 'kassa.json'), JSON.stringify({ backupDir: join(dir, 'second-disk') }));
  assert.equal(resolveHome(argv, {}).backupDir, join(dir, 'second-disk'));
  // Испорченный файл настроек — копии в папке кассы, касса запускается
  writeFileSync(join(dir, 'kassa.json'), '{не json');
  assert.equal(resolveHome(argv, {}).backupDir, join(dir, 'backups'));
  // Флаг без значения — как без флага
  assert.equal(resolveHome(['node', 'kassa.mjs', '--home', '--watch'], {}).logFile, null);
});

test('журнал: строки с временем, ошибки помечены, большой журнал начинается заново', () => {
  const dir = tmp();
  const file = join(dir, 'kassa.log');
  writeFileSync(file, 'x'.repeat(LOG_LIMIT + 1));
  const log = console.log;
  const error = console.error;
  try {
    attachLog(file, () => new Date('2026-11-23T10:00:00Z'));
    console.log('Касса «%s» запущена', 'Arena');
    console.error('сбой', 42);
  } finally {
    console.log = log;
    console.error = error;
  }
  assert.equal(readFileSync(file, 'utf8'), '2026-11-23T10:00:00.000Z Касса «Arena» запущена\n2026-11-23T10:00:00.000Z ОШИБКА сбой 42\n');
  assert.equal(readFileSync(`${file}.old`, 'utf8').length, LOG_LIMIT + 1);
});
