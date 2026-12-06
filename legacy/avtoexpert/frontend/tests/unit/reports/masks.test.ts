import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';
import { maskRuDate, ruDateToIso } from '@/components/ui/date-picker';
import {
  caretAfterMask,
  formatMaskedNumber,
  maskNumberInput,
  parseMaskedNumber,
} from '@/features/reports/lib/numberMask';
import {
  ENGINE_NUMBER_RE,
  maskPlate,
  maskTechPassport,
  TECH_PASSPORT_RE,
  VIN_RE,
} from '@/features/reports/lib/vehicleIds';
import { serverFieldErrors } from '@/features/reports/model/stepFeedback';
import { buildReportNumber } from '@/features/reports/ui/ReportNumberField';

describe('маска чисел', () => {
  it('разбивает тысячи пробелом и понимает запятую', () => {
    expect(maskNumberInput('42000', false)).toBe('42 000');
    expect(maskNumberInput('1250000', false)).toBe('1 250 000');
    expect(maskNumberInput('1.8', true)).toBe('1,8');
    expect(maskNumberInput('1,', true)).toBe('1,');
    expect(maskNumberInput('12a3', false)).toBe('123');
    expect(maskNumberInput('2008', false, false)).toBe('2008');
    expect(maskNumberInput('1.5', false)).toBe('15');
  });

  it('разбирает и показывает значение', () => {
    expect(parseMaskedNumber('1 250 000')).toBe(1_250_000);
    expect(parseMaskedNumber('1,8')).toBe(1.8);
    expect(parseMaskedNumber('')).toBeUndefined();
    expect(formatMaskedNumber(125000, false)).toBe('125 000');
    expect(formatMaskedNumber(0.35, true)).toBe('0,35');
    expect(formatMaskedNumber(undefined, false)).toBe('');
  });

  it('курсор остаётся после той же цифры', () => {
    // «4200|0» → «42 00|0»
    expect(caretAfterMask('42000', 4, '42 000')).toBe(5);
    expect(caretAfterMask('42000', 0, '42 000')).toBe(0);
  });
});

describe('маска даты', () => {
  it('ставит точки и проверяет дату', () => {
    expect(maskRuDate('04102026')).toBe('04.10.2026');
    expect(maskRuDate('0410')).toBe('04.10');
    expect(ruDateToIso('04.10.2026')).toBe('2026-10-04');
    expect(ruDateToIso('31.02.2026')).toBeNull();
    expect(ruDateToIso('04.10.20')).toBeNull();
  });
});

describe('маски госномера и техпаспорта', () => {
  it('ставит «/» после кода региона', () => {
    expect(maskPlate('30a407kb', 'private')).toBe('30/A407KB');
    expect(maskPlate('30 А 407 КВ', 'private')).toBe('30/A407KB');
    expect(maskPlate('3', 'private')).toBe('3');
    expect(maskPlate('t 123 ab', 'other')).toBe('T 123 AB');
  });

  it('госномер вводится по шаблону вида', () => {
    // Физлицо: буква, 3 цифры, 2 буквы; лишнее не вводится.
    expect(maskPlate('30a407kbz', 'private')).toBe('30/A407KB');
    expect(maskPlate('3012345', 'private')).toBe('30/');
    // Юрлицо: 3 цифры и 3 буквы.
    expect(maskPlate('30123abcd', 'legal')).toBe('30/123ABC');
    // Иностранцы: H и M ставятся сами, другая буква не вводится.
    expect(maskPlate('01123456', 'foreign_person')).toBe('01/H123456');
    expect(maskPlate('01A123456', 'foreign_person')).toBe('01/H123456');
    expect(maskPlate('01h1234567', 'foreign_person')).toBe('01/H123456');
    expect(maskPlate('01123456', 'foreign_company')).toBe('01/M123456');
    // Дипломатический: CMD, D или T и до 6 цифр.
    expect(maskPlate('01cmd1234567', 'diplomatic')).toBe('01/CMD123456');
    expect(maskPlate('01d123', 'diplomatic')).toBe('01/D123');
    // Именной: до 6 знаков.
    expect(maskPlate('30sarvarbek', 'personal')).toBe('30/SARVAR');
    expect(maskPlate('3', 'private')).toBe('3');
  });

  it('отделяет серию техпаспорта пробелом', () => {
    expect(maskTechPassport('aaf1234567')).toBe('AAF 1234567');
    expect(maskTechPassport('AAF 1234567')).toBe('AAF 1234567');
    expect(maskTechPassport('ААf1234567')).toBe('AAF 1234567');
  });

  it('регулярки VIN, техпаспорта и номера двигателя совпадают с сервером', () => {
    const server = readFileSync(
      path.resolve(__dirname, '../../../../backend/src/modules/reports/reports.vehicle.ts'),
      'utf8',
    );
    expect(server).toContain(`export const VIN_RE = ${VIN_RE};`);
    expect(server).toContain(`export const TECH_PASSPORT_RE = ${TECH_PASSPORT_RE};`);
    expect(server).toContain(`export const ENGINE_NUMBER_RE = ${ENGINE_NUMBER_RE};`);
    expect(VIN_RE.test('XWB5M31BDCA084597')).toBe(true);
    expect(VIN_RE.test('xwb5m31bdca084597')).toBe(false);
  });

  it('техпаспорт: не больше 3 букв и 7 цифр, буквы только в начале', () => {
    expect(maskTechPassport('AAFF123')).toBe('AAF 123');
    expect(maskTechPassport('AAF12345678')).toBe('AAF 1234567');
    expect(maskTechPassport('AAF12A34')).toBe('AAF 1234');
    expect(maskTechPassport('1234')).toBe('1234');
    expect(TECH_PASSPORT_RE.test('AAF 1234567')).toBe(true);
    expect(TECH_PASSPORT_RE.test('AA 123456')).toBe(true);
    expect(TECH_PASSPORT_RE.test('12345')).toBe(false);
    expect(TECH_PASSPORT_RE.test('ABCDE')).toBe(false);
  });
});

describe('номер заключения', () => {
  it('день и месяц из даты, «07» в конце', () => {
    expect(buildReportNumber('2026-09-30', '4')).toBe('30-4/09/07');
    expect(buildReportNumber('2026-10-03', '12')).toBe('03-12/10/07');
  });
});

describe('ошибки сервера у полей', () => {
  const error400 = (data: unknown) =>
    new AxiosError('bad', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 400,
      statusText: 'Bad Request',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data,
    });

  it('переводит имена полей сервера в имена формы', () => {
    expect(
      serverFieldErrors(
        error400({
          error: 'Проверьте отмеченные поля',
          details: { formErrors: [], fieldErrors: { carYear: ['Год'], analog1Price: ['Цена'] } },
        }),
      ),
    ).toEqual({ car_year: 'Год', analog1_price: 'Цена' });
  });

  it('пропускает ответы без полей', () => {
    expect(serverFieldErrors(error400({ error: 'x' }))).toBeNull();
    expect(serverFieldErrors(new Error('x'))).toBeNull();
  });
});
