import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { applyPendingRestore, Backups } from './backup.js';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';

/** Копии базы кассы: раз в день сама, по кнопке, хранится 14; восстановление — при перезапуске, с проверкой копии */

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'tillo-backup-'));
  dirs.push(d);
  return d;
};
const DAY = 86_400_000;

test('копия раз в день, по кнопке — сколько угодно; хранится 14 последних', () => {
  const dir = tmp();
  const clock = { t: Date.UTC(2026, 10, 20, 10, 0) };
  const db = new Db(join(dir, 'hall.db'));
  const b = new Backups(db, join(dir, 'hall.db'), join(dir, 'backups'), () => clock.t);
  assert.deepEqual(b.list(), []);
  const first = b.ensureDaily();
  assert.equal(first?.kind, 'daily');
  assert.equal(b.ensureDaily(), null, 'второй раз за день — нет');
  clock.t += 60_000;
  assert.equal(b.make('manual').kind, 'manual');
  assert.equal(b.list().length, 2);
  for (let i = 1; i <= 20; i++) {
    clock.t += DAY;
    b.ensureDaily();
  }
  const list = b.list();
  assert.equal(list.length, 14);
  assert.ok(list[0].at >= list[13].at, 'новые сверху');
  db.close();
});

test('восстановление: копия проверяется, ставится при перезапуске, текущая база сохраняется перед этим', () => {
  const dir = tmp();
  const dbPath = join(dir, 'hall.db');
  const backupDir = join(dir, 'backups');
  const clock = { t: Date.UTC(2026, 10, 20, 10, 0) };
  let db = new Db(dbPath);
  let hall = new Hall(db, { now: () => clock.t });
  hall.addPc({ name: 'ПК 1', zone: '' });
  const b = new Backups(db, dbPath, backupDir, () => clock.t);
  const copy = b.make('manual');
  // После копии добавили ещё компьютер — после восстановления его не будет
  hall.addPc({ name: 'ПК 2', zone: '' });

  assert.throws(() => b.requestRestore('нет-такой.db'), (e: HallError) => e.code === 'NOT_FOUND');
  // Испорченная копия рабочую базу не заменит
  writeFileSync(join(backupDir, 'tillo-20261119-100000-daily.db'), 'это не база');
  assert.throws(() => b.requestRestore('tillo-20261119-100000-daily.db'), (e: HallError) => e.code === 'BAD_BACKUP');

  b.requestRestore(copy.name);
  assert.equal(b.pendingRestore(), copy.name);
  b.cancelRestore();
  assert.equal(b.pendingRestore(), null);
  b.requestRestore(copy.name);
  db.close();

  // Перезапуск кассы
  clock.t += 60_000;
  assert.equal(applyPendingRestore(dbPath, backupDir, clock.t), copy.name);
  assert.equal(applyPendingRestore(dbPath, backupDir, clock.t), null, 'отметка снята — второй раз не ставится');
  db = new Db(dbPath);
  hall = new Hall(db, { now: () => clock.t });
  assert.deepEqual(hall.snapshot().map((p) => p.name), ['ПК 1']);
  // Текущая база перед восстановлением — тоже в копиях
  const before = new Backups(db, dbPath, backupDir, () => clock.t).list().find((x) => x.kind === 'before-restore');
  assert.ok(before && existsSync(join(backupDir, before.name)));
  const old = new Db(join(backupDir, before.name));
  assert.deepEqual(new Hall(old).snapshot().map((p) => p.name), ['ПК 1', 'ПК 2']);
  old.close();
  db.close();
});
