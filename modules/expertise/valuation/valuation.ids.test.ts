import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectPlateKind, formatPlate, latinUpper, maskEngineNumber, maskPlate, maskTechPassport, maskVin, normalizePlate, ownerNameError, plateError, vinModelYears } from './valuation.ids.js';

/** Проверки перенесены из AvtoExpert Pro (vehicleIds.test.ts, masks.test.ts) */

test('вид госномера по значению', () => {
  const cases: Array<[string, string]> = [
    ['30/A407KB', 'private'],
    ['01 123 ABC', 'legal'],
    ['01H123456', 'foreign_person'],
    ['01/M123456', 'foreign_company'],
    ['01/D123', 'diplomatic'],
    ['30 SARVAR', 'personal'],
    ['TRANZIT 12', 'other'],
  ];
  for (const [plate, kind] of cases) assert.equal(detectPlateKind(plate), kind, plate);
});

test('номер как в техпаспорте, русские двойники — латиницей', () => {
  assert.equal(formatPlate('30 а407кв', 'private'), '30/A407KB');
  assert.equal(formatPlate('01-123-abc', 'legal'), '01/123ABC');
  assert.equal(latinUpper('ХАМ'), 'XAM');
});

test('ошибки номера по выбранному виду', () => {
  assert.equal(plateError('30/A407KB', 'private'), null);
  assert.match(plateError('30/123ABC', 'private') ?? '', /30\/A407KB/);
  assert.notEqual(plateError('00/A407KB', 'private'), null, 'код региона 00 не бывает');
  assert.notEqual(plateError('123', 'private'), null);
  assert.equal(plateError('30/123ABC', 'legal'), null);
  assert.equal(plateError('', 'other'), 'Укажите госномер');
  assert.notEqual(plateError('слишком длинный номер 123456', 'other'), null);
});

test('маска при наборе: лишнее отбрасывается, «/», H и M ставятся сами', () => {
  assert.equal(maskPlate('30a407kb', 'private'), '30/A407KB');
  assert.equal(maskPlate('30a407kbzzz999', 'private'), '30/A407KB', 'длиннее номера не набрать');
  assert.equal(maskPlate('01123456', 'foreign_person'), '01/H123456');
  assert.equal(maskPlate('01123456', 'foreign_company'), '01/M123456');
  assert.equal(maskPlate('30sarvar77', 'personal'), '30/SARVAR');
  assert.equal(maskPlate('tranzit 12!!!', 'other'), 'TRANZIT 12');
  assert.equal(maskPlate('30', 'private'), '30');
});

test('номер для записи в дело: подходящий формат приводится к «30/A407KB», остальное — «другой формат» с проверкой', () => {
  assert.deepEqual(normalizePlate('30 а407кв'), { plate: '30/A407KB', error: null });
  assert.deepEqual(normalizePlate('  '), { plate: '', error: null });
  assert.deepEqual(normalizePlate('tranzit  12'), { plate: 'TRANZIT 12', error: null });
  assert.notEqual(normalizePlate('!!!').error, null);
  assert.notEqual(normalizePlate('ОЧЕНЬ ДЛИННЫЙ НОМЕР ИЗ 20 ЗНАКОВ').error, null);
});

test('VIN, номер двигателя и техпаспорт при наборе', () => {
  assert.equal(maskVin('xwb5m31bdca084597zzz'), 'XWB5M31BDCA084597');
  assert.equal(maskVin('xwb5m31bdca08459o'), 'XWB5M31BDCA08459', 'буквы I, O, Q в VIN не бывают');
  assert.equal(maskEngineNumber('f16d3 123456!?'), 'F16D3 123456');
  assert.equal(maskTechPassport('aaf1234567'), 'AAF 1234567');
  assert.equal(maskTechPassport('аaf 12345678999'), 'AAF 1234567', 'русская А заменена, цифр не больше семи');
  assert.equal(maskTechPassport('aa'), 'AA');
});

test('ФИО владельца: два слова, буквы; пустое — не ошибка черновика', () => {
  assert.equal(ownerNameError('Қурбонов Асад'), null);
  assert.equal(ownerNameError("Qo'chqorov G‘ayrat"), null);
  assert.equal(ownerNameError('«INVEST EXPERT PRO» МЧЖ'), null);
  assert.equal(ownerNameError('Иванов'), 'Укажите фамилию и имя полностью');
  assert.notEqual(ownerNameError('12345 678'), null);
  assert.equal(ownerNameError(''), null);
});

test('год по 10-му знаку VIN', () => {
  assert.deepEqual(vinModelYears('KL1ZA69X9NB556245'), [1992, 2022]);
  assert.deepEqual(vinModelYears('XWB3D32BD8A001095'), [2008, 2038]);
  assert.deepEqual(vinModelYears('XWB3D32BDUA001095'), []);
});
