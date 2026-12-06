import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  formatUzDate,
  numberToWordsUz,
} from '../../../src/modules/reports/reports.format';

describe('docFormat', () => {
  it('formats dates in Uzbek', () => {
    expect(formatUzDate(new Date('2026-05-11T00:00:00'))).toBe('2026 йил 11-май');
    expect(formatUzDate(new Date('2026-01-05T00:00:00'))).toBe('2026 йил 05-январь');
    expect(formatUzDate(null)).toBe('');
    expect(formatUzDate('not a date')).toBe('');
  });

  it('formats money with thousands separators', () => {
    expect(formatMoney(319620)).toBe('319 620');
    expect(formatMoney(1000000)).toBe('1 000 000');
    expect(formatMoney(999)).toBe('999');
    expect(formatMoney(null)).toBe('0');
    expect(formatMoney(12.6)).toBe('13');
  });

  it('spells numbers in Uzbek', () => {
    expect(numberToWordsUz(847280)).toBe('саккиз юз қирқ етти минг икки юз саксон');
    expect(numberToWordsUz(0)).toBe('нол');
    expect(numberToWordsUz(1000)).toBe('минг');
    expect(numberToWordsUz(2001)).toBe('икки минг бир');
    expect(numberToWordsUz(100)).toBe('юз');
    expect(numberToWordsUz(1500000)).toBe('бир миллион беш юз минг');
    expect(numberToWordsUz(15)).toBe('ўн беш');
  });
});
