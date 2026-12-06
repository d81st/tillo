import { describe, expect, it } from 'vitest';
import {
  FIELD_LABELS,
  fieldLabel,
  firstIncompleteStep,
  missingBySection,
  SECTIONS,
} from '@/features/reports/lib/sections';

describe('разделы заключения', () => {
  it('раскладывает незаполненные поля по разделам', () => {
    const by = missingBySection(['report_number', 'vin_code', 'analogs', 'repair_works']);
    expect(by[1]).toEqual(['report_number']);
    expect(by[2]).toEqual(['vin_code']);
    expect(by[3]).toEqual(['analogs']);
    expect(by[4]).toEqual(['repair_works']);
    expect(by[5]).toEqual([]);
  });

  it('находит первый незаполненный раздел', () => {
    expect(firstIncompleteStep(['hourly_rate', 'car_class'])).toBe(3);
    expect(firstIncompleteStep([])).toBeNull();
  });

  it('у каждого обязательного поля есть раздел и понятное название', () => {
    const inSections = SECTIONS.flatMap((s) => s.fields);
    for (const field of Object.keys(FIELD_LABELS)) {
      expect(inSections).toContain(field);
    }
    expect(fieldLabel('vin_code')).toBe('VIN');
  });
});
