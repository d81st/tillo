import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';
import { normalizeMac, parsePcList } from './pcimport.js';

describe('загрузка списка компьютеров', () => {
  test('MAC приводится к одному виду, неверный отвергается', () => {
    assert.equal(normalizeMac('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF');
    assert.equal(normalizeMac('AABBCCDDEEFF'), 'AA:BB:CC:DD:EE:FF');
    assert.equal(normalizeMac('AA:BB:CC:DD:EE'), '');
    assert.equal(normalizeMac('ZZ:BB:CC:DD:EE:FF'), '');
  });

  test('таблица из Excel и список «через пробел»: название, зона, MAC в любом месте, IP пропускается', () => {
    const rows = parsePcList(
      ['Имя\tЗона\tIP\tMAC', '7\tVIP-1\t192.168.1.17\tAA-BB-CC-DD-EE-07', 'ПК 8;General;;aabbccddee08', 'ПК 9 VIP-2 AA:BB:CC:DD:EE:09', 'ПК 10', '', 'ПК 11,General'].join('\n'),
    );
    assert.deepEqual(
      rows.map((r) => [r.name, r.zone, r.mac, r.problem]),
      [
        ['ПК 7', 'VIP-1', 'AA:BB:CC:DD:EE:07', ''],
        ['ПК 8', 'General', 'AA:BB:CC:DD:EE:08', ''],
        ['ПК 9', 'VIP-2', 'AA:BB:CC:DD:EE:09', ''],
        ['ПК 10', '', '', ''],
        ['ПК 11', 'General', '', ''],
      ],
    );
    // Заголовок пропущен, номера строк — по тексту
    assert.deepEqual(rows.map((r) => r.line), [2, 3, 4, 5, 7]);
  });

  test('ошибки строк: повтор названия, слишком длинное название, строка без названия', () => {
    const rows = parsePcList(['ПК 1;VIP', 'пк 1;VIP', `${'я'.repeat(41)};General`, 'AA:BB:CC:DD:EE:FF'].join('\n'));
    assert.deepEqual(rows.map((r) => r.problem !== ''), [false, true, true, true]);
  });
});

describe('загрузка списка в кассу', () => {
  const hall = () => {
    const h = new Hall(new Db(':memory:'), { now: () => Date.UTC(2026, 11, 6, 12), tzOffsetMin: 300 });
    h.openShift({ cashStart: 0, operator: 'Проверка' });
    return h;
  };

  test('новые добавляются, заведённые обновляются, предпросмотр ничего не меняет', () => {
    const h = hall();
    h.addPc({ name: 'ПК 1', zone: 'General' });
    const text = ['1;VIP-1;AA:BB:CC:DD:EE:01', '2;General;AA:BB:CC:DD:EE:02', '3;VIP-2'].join('\n');
    const preview = h.importPcs(text, { dryRun: true });
    assert.deepEqual([preview.added, preview.updated, preview.problems], [2, 1, 0]);
    assert.equal(h.snapshot().length, 1, 'предпросмотр не добавил компьютеров');
    const done = h.importPcs(text);
    assert.deepEqual([done.added, done.updated], [2, 1]);
    const pcs = h.snapshot();
    assert.deepEqual(pcs.map((p) => [p.name, p.zone, p.mac]), [
      ['ПК 1', 'VIP-1', 'AA:BB:CC:DD:EE:01'],
      ['ПК 2', 'General', 'AA:BB:CC:DD:EE:02'],
      ['ПК 3', 'VIP-2', ''],
    ]);
    // Повторная загрузка того же списка — ничего нового; MAC не стирается пустым значением
    const again = h.importPcs('1;VIP-1\n2;General\n3;VIP-2');
    assert.deepEqual([again.added, again.updated], [0, 3]);
    assert.equal(h.snapshot()[0].mac, 'AA:BB:CC:DD:EE:01');
  });

  test('строка с ошибкой — загрузка целиком отклоняется, ничего не добавлено', () => {
    const h = hall();
    const bad = () => h.importPcs('ПК 1;General\nПК 1;VIP');
    assert.throws(bad, (e: unknown) => e instanceof HallError && e.code === 'VALIDATION');
    assert.equal(h.snapshot().length, 0, 'ничего не добавлено, даже первая строка');
  });

  test('неверный MAC при правке компьютера — отказ', () => {
    const h = hall();
    const { id } = h.addPc({ name: 'ПК 1' });
    assert.throws(() => h.renamePc(id, { name: 'ПК 1', mac: '123' }), (e: unknown) => e instanceof HallError && e.code === 'VALIDATION');
    h.renamePc(id, { name: 'ПК 1', mac: 'aa-bb-cc-dd-ee-ff' });
    assert.equal(h.snapshot()[0].mac, 'AA:BB:CC:DD:EE:FF');
  });
});
