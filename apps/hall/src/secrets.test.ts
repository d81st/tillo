import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { Cloud } from './cloud.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { fileSealer, isSealed } from './secrets.js';

/** Секреты в базе кассы: копия базы без файла ключа ничего не раскрывает */

const dir = mkdtempSync(join(tmpdir(), 'tillo-secret-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const KEY = 'app-key-0123456789abcdef-secret';
const siteFetch = (async (url: string | URL | Request) => {
  if (String(url).endsWith('/pair')) return new Response(JSON.stringify({ key: KEY, app: { id: 1, name: 'ПК-зал', businessName: 'Arena' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  return new Response('{}', { status: 200 });
}) as typeof fetch;

describe('закрытие секретов в базе', () => {
  test('шифр: открывается своим ключом, чужой ключ и подмена — нет; ключ в файле только для владельца', () => {
    const path = join(dir, 'a', 'kassa.secret');
    const a = fileSealer(path);
    const sealed = a.seal('секрет');
    assert.ok(isSealed(sealed));
    assert.ok(!sealed.includes('секрет'));
    assert.notEqual(a.seal('секрет'), sealed, 'каждый раз новый вектор');
    assert.equal(a.open(sealed), 'секрет');
    assert.equal(fileSealer(path).open(sealed), 'секрет', 'после перезапуска — тот же ключ из файла');
    assert.equal(statSync(path).mode & 0o077, 0, 'файл ключа — права только владельцу');
    assert.equal(fileSealer(join(dir, 'b', 'kassa.secret')).open(sealed), null, 'другой ключ — не открывается');
    // Меняем именно на другое: шифр случайный и раз в несколько тысяч запусков сам кончается на «AA»
    assert.equal(a.open(sealed.slice(0, -2) + (sealed.endsWith('AA') ? 'BB' : 'AA')), null, 'подмена — не открывается');
    assert.equal(a.open('старая запись'), 'старая запись', 'запись без метки — как есть');
    assert.match(readFileSync(path, 'utf8'), /^[A-Za-z0-9+/=]{44}$/);
  });

  test('ключ кассы для сайта в базе закрыт; копия базы без файла ключа считается неподключённой, на месте — работает', async () => {
    const sealer = fileSealer(join(dir, 'c', 'kassa.secret'));
    const db = new Db(':memory:');
    const hall = new Hall(db);
    const cloud = new Cloud(db, hall, { url: 'http://127.0.0.1:9', fetch: siteFetch, sealer });
    await cloud.pair('123456');
    assert.equal(cloud.linked, true);
    const stored = db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'cloud.key'`)!.value;
    assert.ok(isSealed(stored) && !stored.includes(KEY), 'в базе ключа открытым текстом нет');
    // Перезапуск кассы с тем же файлом ключа
    assert.equal(new Cloud(db, hall, { url: 'http://127.0.0.1:9', fetch: siteFetch, sealer: fileSealer(join(dir, 'c', 'kassa.secret')) }).linked, true);
    // Копию базы унесли (файла ключа нет): сайт не подключён, ключ не раскрывается
    const stolen = new Cloud(db, hall, { url: 'http://127.0.0.1:9', fetch: siteFetch, sealer: fileSealer(join(dir, 'other', 'kassa.secret')) });
    assert.equal(stolen.linked, false);
    db.close();
  });

  test('ключ, записанный до закрытия секретов, закрывается при первом запуске', () => {
    const db = new Db(':memory:');
    const hall = new Hall(db);
    db.run(`INSERT INTO settings (key, value) VALUES ('cloud.key', ?)`, KEY);
    const cloud = new Cloud(db, hall, { url: 'http://127.0.0.1:9', fetch: siteFetch, sealer: fileSealer(join(dir, 'd', 'kassa.secret')) });
    assert.equal(cloud.linked, true);
    assert.ok(isSealed(db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'cloud.key'`)!.value));
    db.close();
  });
});
