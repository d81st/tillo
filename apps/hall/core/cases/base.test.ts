import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import { applyPendingRestore, Backups } from '../../src/backup.js';
import { Db, STEPS } from '../../src/db.js';
import { HallError } from '../../src/errors.js';
import { fileSealer, isSealed } from '../../src/secrets.js';
import { startShow } from '../../src/show.js';

/**
 * База кассы на двух серверах (учебник, глава 44): что сделал один — открывает другой, и наоборот. Так можно перейти
 * на Rust и в любой момент вернуться. Руки Rust — core/examples/base.rs (собрать заранее): cd apps/hall && npm run core:base
 */

const exe = fileURLToPath(new URL(`../target/debug/examples/base${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
// Вывод разбираем как JSON: null, число, строка или объект
const rust = (...args: string[]) => JSON.parse(execFileSync(exe, args, { encoding: 'utf8', maxBuffer: 1 << 28 }));

const root = mkdtempSync(join(tmpdir(), 'tillo-base-'));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const dir = () => mkdtempSync(join(root, `${++n}-`));

const dump = (path: string) => {
  const d = new DatabaseSync(path);
  const names = d.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all().map((r) => String(r.name));
  const out = Object.fromEntries(names.map((t) => [t, d.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => ({ ...r }))]));
  d.close();
  return out;
};
const schema = (path: string) => {
  const d = new DatabaseSync(path);
  const rows = d.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all().map((r) => ({ ...r }));
  assert.equal(d.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
  assert.deepEqual(d.prepare('PRAGMA foreign_key_check').all(), []);
  d.close();
  return rows;
};

describe('база: Node.js ↔ Rust', () => {
  test('новая база — одинаковая до последнего индекса', () => {
    const d = dir();
    new Db(join(d, 'node.db')).close();
    assert.equal(rust('migrate', join(d, 'rust.db')), STEPS.length);
    assert.deepEqual(schema(join(d, 'rust.db')), schema(join(d, 'node.db')));
  });

  test('база любой прошлой версии обновляется одинаково, данные целы', () => {
    for (let v = 1; v < STEPS.length; v++) {
      const d = dir();
      const old = new DatabaseSync(join(d, 'node.db'));
      old.exec('CREATE TABLE schema_version (version INTEGER NOT NULL)');
      for (let i = 0; i < v; i++) {
        old.exec(STEPS[i]);
        old.prepare('INSERT INTO schema_version (version) VALUES (?)').run(i + 1);
      }
      old.exec(`
        INSERT INTO pcs (ext_id, name, created_at) VALUES ('p1', 'ПК «1»', 1);
        INSERT INTO sessions (ext_id, pc_id, pc_name, zone, mode, status, tariff, started_at, paid) VALUES ('s1', 1, 'ПК «1»', '', 'time', 'done', '{}', 1800000000000, 12000);
        INSERT INTO session_segments (session_id, from_ms, to_ms) VALUES (1, 1800000000000, 1800003600000);
        INSERT INTO packages (name, minutes, price) VALUES ('Ночь', 480, 40000);`);
      if (v >= 2) old.exec(`INSERT INTO shifts (status, opened_at, opened_by) VALUES ('open', 5, 'Дильшод'); INSERT INTO money (at, shift_id, session_id, kind, method, amount) VALUES (6, 1, 1, 'sale', 'cash', 12000)`);
      if (v >= 4) old.exec(`INSERT INTO guests (ext_id, name, login, balance, created_at) VALUES ('g1', 'Азиз', 'aziz', 5000, 7)`);
      old.close();
      copyFileSync(join(d, 'node.db'), join(d, 'rust.db'));
      new Db(join(d, 'node.db')).close();
      assert.equal(rust('migrate', join(d, 'rust.db')), STEPS.length, `с версии ${v}`);
      assert.deepEqual(schema(join(d, 'rust.db')), schema(join(d, 'node.db')), `с версии ${v}`);
      const [a, b] = [dump(join(d, 'node.db')), dump(join(d, 'rust.db'))];
      // Номер смены для сайта в шаге 7 — случайный: сверяем вид, а не значение
      if (v < 7) for (const s of [...a.shifts, ...b.shifts]) {
        assert.match(String(s.ext_id), /^[0-9a-f]{32}$/);
        s.ext_id = '*';
      }
      assert.deepEqual(b, a, `с версии ${v}`);
    }
  });

  test('вечер живого зала: Rust читает те же строки; пишет и гаснет — Node.js видит записанное и продолжает', async () => {
    const db = join(dir(), 'hall.db');
    const show = await startShow({ port: 0, host: '127.0.0.1', dbFile: db });
    await show.stop();
    const before = dump(db);
    const filled = Object.keys(before).filter((t) => before[t].length);
    for (const t of ['pcs', 'sessions', 'session_segments', 'shifts', 'money', 'guests', 'guest_ops', 'bar_sales', 'bookings', 'staff', 'events']) assert.ok(filled.includes(t), `в базе показа пусто: ${t}`);
    assert.deepEqual(rust('dump', db), before);

    // Rust записал и вышел, не закрывая базу: записи лежат в журнале
    assert.deepEqual(rust('write', db), { refused: true });
    assert.ok(statSync(`${db}-wal`).size > 0);
    const node = new Db(db);
    assert.equal(node.get(`SELECT COUNT(*) AS n FROM events WHERE kind = 'rust'`)!.n, 100, 'сорванная запись следа не оставила');
    node.run(`INSERT INTO events (at, kind) VALUES (1, 'node')`);
    node.close();
    schema(db);
    assert.deepEqual(rust('dump', db), dump(db));
  });
});

describe('секреты: Node.js ↔ Rust', () => {
  const texts = ['', 'ключ кассы 🔑', 'x'.repeat(5000), 'sealed:v1:', 'a:b:c'];

  test('один закрыл — другой открыл; файл ключа общий, кто бы его ни создал', () => {
    for (const first of ['node', 'rust']) {
      const key = join(dir(), 'a', 'kassa.secret');
      if (first === 'rust') rust('seal', key, 'x');
      const node = fileSealer(key);
      const file = readFileSync(key, 'utf8');
      for (const t of texts) {
        const sealed = rust('seal', key, t) as string;
        assert.ok(isSealed(sealed));
        assert.equal(node.open(sealed), t);
        assert.equal(rust('open', key, node.seal(t)), t);
      }
      assert.equal(readFileSync(key, 'utf8'), file, 'ключ не заменён');
      assert.match(file, /^[A-Za-z0-9+/=]{44}$/);
      if (process.platform !== 'win32') assert.equal(statSync(key).mode & 0o077, 0);
    }
  });

  test('чужой ключ, подмена и мусор не открываются; старая запись — как есть', () => {
    const d = dir();
    const [key, other] = [join(d, 'kassa.secret'), join(d, 'other.secret')];
    const node = fileSealer(key);
    const sealed = node.seal('секрет');
    const [iv, tag, data] = sealed.slice('sealed:v1:'.length).split(':');
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    for (const bad of [`${flip(iv)}:${tag}:${data}`, `${iv}:${flip(tag)}:${data}`, `${iv}:${tag}:${flip(data)}`, `${iv}:${tag}`, iv, '', '::', ':::', `${iv}::${data}`, `!:${tag}:${data}`]) {
      assert.equal(node.open(`sealed:v1:${bad}`), null, bad);
      assert.equal(rust('open', key, `sealed:v1:${bad}`), null, bad);
    }
    assert.equal(rust('open', other, sealed), null);
    assert.equal(rust('open', key, 'старая запись'), 'старая запись');
  });

  test('файл ключа, поправленный руками, оба читают одинаково и не заменяют', () => {
    const key = join(dir(), 'kassa.secret');
    const sealed = fileSealer(key).seal('секрет');
    const file = readFileSync(key, 'utf8');
    const url = file.replaceAll('+', '-').replaceAll('/', '_');
    for (const text of [`${file}\r\n`, `\ufeff${file}`, url, file.replace(/=+$/, ''), `${file.slice(0, 20)}\n${file.slice(20)}`]) {
      writeFileSync(key, text);
      assert.equal(fileSealer(key).open(sealed), 'секрет');
      assert.equal(rust('open', key, sealed), 'секрет', JSON.stringify(text.length));
      assert.equal(readFileSync(key, 'utf8'), text);
    }
  });
});

describe('копии базы: Node.js ↔ Rust', () => {
  const NOW = Date.UTC(2026, 11, 22, 18, 59, 58);
  const DAY = 86_400_000;
  const setup = () => {
    const d = dir();
    const [db, bd] = [join(d, 'зал', '..', 'hall.db'), join(d, 'backups')];
    const node = new Db(db);
    node.run(`INSERT INTO pcs (ext_id, name, created_at) VALUES ('p1', 'ПК 1', 1)`);
    node.close();
    return { db, bd };
  };
  const withNode = <T>(db: string, bd: string, now: number, f: (b: Backups, d: Db) => T): T => {
    const d = new Db(db);
    try {
      return f(new Backups(d, db, bd, () => now), d);
    } finally {
      d.close();
    }
  };
  const names = (list: Array<{ name: string }>) => list.map((b) => b.name);
  const whole = (list: Array<{ at: number }>) => list.map((b) => ({ ...b, at: Math.trunc(b.at) }));

  test('имена копий по календарю — одинаковые: високосные годы, полночь клуба, несколько за секунду', () => {
    const { db, bd } = setup();
    const moments = [0, -1, NOW, Date.UTC(2028, 1, 28, 19), Date.UTC(2028, 1, 29, 18, 59, 59), Date.UTC(2100, 1, 28, 19), Date.UTC(2000, 1, 29, 5), Date.UTC(2026, 11, 31, 19)];
    for (let i = 0; i < 12; i++) moments.push(Math.floor((Math.sin(i + 1) + 1) * 2e12));
    for (const [i, now] of moments.entries()) {
      const [a, b] = [`${bd}-n${i}`, `${bd}-r${i}`];
      const node = withNode(db, a, now, (x) => [x.make().name, x.make().name, x.make().name]);
      assert.deepEqual([0, 1, 2].map(() => (rust('make', db, b, String(now)) as { name: string }).name), node);
    }
  });

  test('список, копия раз в день и чистка лишних — одинаковые', () => {
    const { db, bd } = setup();
    withNode(db, bd, NOW, (b) => b.make());
    // Чужие файлы в папке копиями не считаются
    for (const f of ['tillo-20261120-143005-weekly.db', 'tillo-20261120-1430-daily.db', 'x-tillo-20261120-143005-daily.db', 'tillo-20261120-143005-daily.db.part', 'tillo-20261120-143005-daily-1-2.db', 'tillo-20261120-143005-daily-.db', 'tillo-20261120-143005.db', 'readme.txt']) writeFileSync(join(bd, f), '');
    for (const f of ['tillo-20260101-000000-before-restore-3.db', 'tillo-20260101-000000-daily.db', 'tillo-20260101-000000-daily-12.db']) writeFileSync(join(bd, f), '');
    for (const f of readdirSync(bd)) utimesSync(join(bd, f), 1000, 1000);
    const list = withNode(db, bd, NOW, (b) => b.list());
    assert.equal(list.length, 4);
    assert.deepEqual(rust('list', db, bd), whole(list));

    assert.equal(rust('daily', db, bd, String(NOW)), null, 'сегодня копия уже есть — её сделал Node.js');
    const made = rust('daily', db, bd, String(NOW + DAY)) as { name: string; kind: string };
    assert.equal(made.kind, 'daily');
    assert.equal(withNode(db, bd, NOW + DAY, (b) => b.ensureDaily()), null, 'и наоборот');

    for (let i = 2; i < 16; i++) rust('daily', db, bd, String(NOW + i * DAY));
    const left = rust('list', db, bd) as Array<{ name: string; kind: string }>;
    assert.equal(left.filter((b) => b.kind !== 'before-restore').length, 14);
    assert.equal(left.filter((b) => b.kind === 'before-restore').length, 1);
    assert.deepEqual(names(withNode(db, bd, NOW, (b) => b.list())), names(left));
    assert.ok(existsSync(join(bd, 'readme.txt')) && existsSync(join(bd, 'tillo-20261120-143005-weekly.db')), 'чужие файлы не тронуты');
  });

  const count = (path: string) => dump(path).pcs.length;

  test('копию одного сервера ставит другой', () => {
    for (const asks of ['node', 'rust']) {
      const { db, bd } = setup();
      const copy = asks === 'node' ? withNode(db, bd, NOW, (b) => b.make().name) : (rust('make', db, bd, String(NOW)) as { name: string }).name;
      withNode(db, bd, NOW, (_b, d) => d.run(`INSERT INTO pcs (ext_id, name, created_at) VALUES ('p2', 'ПК 2', 2)`));
      if (asks === 'node') withNode(db, bd, NOW, (b) => b.requestRestore(copy));
      else rust('request', db, bd, copy);
      assert.equal(rust('pending', db, bd), copy);
      assert.equal(withNode(db, bd, NOW, (b) => b.pendingRestore()), copy);
      const applied = asks === 'node' ? rust('apply', db, bd, String(NOW)) : applyPendingRestore(db, bd, NOW);
      assert.equal(applied, copy);
      assert.equal(count(db), 1);
      assert.equal(count(join(bd, 'tillo-20261222-235958-before-restore.db')), 2, 'прежняя база сохранена');
      assert.equal(rust('apply', db, bd, String(NOW)), null, 'второй раз не ставится');
      assert.equal(rust('pending', db, bd), null);
    }
  });

  test('отказы: нет копии, копия испорчена; отмена', () => {
    const { db, bd } = setup();
    const copy = (rust('make', db, bd, String(NOW)) as { name: string }).name;
    writeFileSync(join(bd, 'tillo-20261119-100000-daily.db'), 'это не база');
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return { code: (e as HallError).code, message: (e as HallError).message };
      }
    };
    for (const name of ['нет-такой.db', '../hall.db', 'tillo-20261119-100000-daily.db']) assert.deepEqual(rust('request', db, bd, name), code(() => withNode(db, bd, NOW, (b) => b.requestRestore(name))));
    rust('request', db, bd, copy);
    rust('cancel', db, bd);
    assert.equal(rust('apply', db, bd, String(NOW)), null);
  });

  test('рабочая база повреждена, свет пропадал посередине, копировать некуда', () => {
    const { db, bd } = setup();
    withNode(db, bd, NOW, (_b, d) => d.tx(() => {
      for (let i = 0; i < 2000; i++) d.run(`INSERT INTO events (at, kind, data) VALUES (?, 'x', ?)`, i, 'y'.repeat(200));
    }));
    const copy = (rust('make', db, bd, String(NOW)) as { name: string }).name;
    rust('request', db, bd, copy);
    const f = openSync(db, 'r+');
    writeSync(f, Buffer.alloc(40_960, 0xff), 0, 40_960, Math.floor(statSync(db).size / 2 / 4096) * 4096);
    closeSync(f);
    writeFileSync(`${db}.next`, 'обрывок прошлой попытки');
    assert.equal(rust('apply', db, bd, String(NOW)), copy);
    schema(db);
    assert.equal(dump(db).events.length, 2000);
    assert.equal((rust('request', db, bd, 'tillo-20261222-235958-before-restore.db') as { code: string }).code, 'BAD_BACKUP');

    rust('request', db, bd, copy);
    // Вместо папки копий — файл: сохранить текущую базу некуда
    assert.ok('broken' in (rust('apply', db, copyTo(bd), String(NOW)) as object));
    assert.equal(rust('pending', db, bd), null, 'отметка снята — касса не падает по кругу');
    assert.equal(dump(db).events.length, 2000);
  });
  const copyTo = (bd: string) => {
    writeFileSync(`${bd}-file`, '');
    return `${bd}-file`;
  };
});
