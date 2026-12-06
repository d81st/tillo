import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  detectPlateKind,
  formatPlate,
  latinUpper,
  OWNER_NAME_RE,
  ownerNameError,
  plateError,
  vinModelYears,
} from '@/features/reports/lib/vehicleIds';
import { step1Schema } from '@/features/reports/schema/step1.schema';
import {
  MAX_DOORS,
  MAX_ENGINE_CYLINDERS,
  MAX_ENGINE_POWER,
  MAX_ENGINE_VOLUME,
  MAX_SEATS,
  MIN_DOORS,
  MIN_ENGINE_CYLINDERS,
  MIN_ENGINE_POWER,
  MIN_ENGINE_VOLUME,
  MIN_SEATS,
  step2Schema,
} from '@/features/reports/schema/step2.schema';

describe('license plate', () => {
  it.each([
    ['30/A407KB', 'private'],
    ['01 123 ABC', 'legal'],
    ['01H123456', 'foreign_person'],
    ['01/M123456', 'foreign_company'],
    ['01/D123', 'diplomatic'],
    ['30 SARVAR', 'personal'],
    ['TRANZIT 12', 'other'],
  ])('%s → %s', (plate, kind) => {
    expect(detectPlateKind(plate)).toBe(kind);
  });

  it('formats as in the tech passport, Cyrillic look-alikes become Latin', () => {
    expect(formatPlate('30 а407кв', 'private')).toBe('30/A407KB');
    expect(formatPlate('01-123-abc', 'legal')).toBe('01/123ABC');
    expect(latinUpper('ХАМ')).toBe('XAM');
  });

  it('checks the format of the chosen kind', () => {
    expect(plateError('30/A407KB', 'private')).toBeNull();
    expect(plateError('30/123ABC', 'private')).toContain('30/A407KB');
    expect(plateError('00/A407KB', 'private')).not.toBeNull();
    expect(plateError('123', 'private')).not.toBeNull();
    expect(plateError('30/123ABC', 'legal')).toBeNull();
    expect(plateError('', 'other')).toBe('Укажите госномер');
  });
});

describe('правила шага 2 совпадают с сервером', () => {
  const backend = (file: string) =>
    readFileSync(path.resolve(__dirname, '../../../../backend/src', file), 'utf8');

  it('регулярка ФИО и границы чисел машины те же', () => {
    expect(backend('modules/reports/reports.owner.ts')).toContain(OWNER_NAME_RE.toString());
    const schemas = backend('modules/reports/reports.schema.ts');
    const literal = (n: number) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '_');
    const pairs = [
      ['MIN_SEATS', MIN_SEATS],
      ['MAX_SEATS', MAX_SEATS],
      ['MIN_DOORS', MIN_DOORS],
      ['MAX_DOORS', MAX_DOORS],
      ['MIN_ENGINE_VOLUME', MIN_ENGINE_VOLUME],
      ['MAX_ENGINE_VOLUME', MAX_ENGINE_VOLUME],
      ['MIN_ENGINE_POWER', MIN_ENGINE_POWER],
      ['MAX_ENGINE_POWER', MAX_ENGINE_POWER],
      ['MIN_ENGINE_CYLINDERS', MIN_ENGINE_CYLINDERS],
      ['MAX_ENGINE_CYLINDERS', MAX_ENGINE_CYLINDERS],
    ] as const;
    for (const [name, value] of pairs) {
      const shown = value >= 1000 ? literal(value) : String(value);
      expect(schemas).toContain(`export const ${name} = ${shown};`);
    }
  });
});

describe('owner name', () => {
  it('accepts Cyrillic (with Uzbek letters) and Latin, at least two words', () => {
    expect(ownerNameError('Қурбонов Асад')).toBeNull();
    expect(ownerNameError("Qo'chqorov G‘ayrat")).toBeNull();
    expect(ownerNameError('«INVEST EXPERT PRO» МЧЖ')).toBeNull();
    expect(ownerNameError('Иванов')).toBe('Укажите фамилию и имя полностью');
    expect(ownerNameError('12345 678')).not.toBeNull();
  });
});

describe('VIN model year', () => {
  it('reads the 10th character', () => {
    expect(vinModelYears('KL1ZA69X9NB556245')).toEqual([1992, 2022]);
    expect(vinModelYears('XWB3D32BD8A001095')).toEqual([2008, 2038]);
    expect(vinModelYears('XWB3D32BDUA001095')).toEqual([]);
  });
});

describe('step 2 schema', () => {
  const valid = {
    car_model: 'Chevrolet Cobalt',
    car_year: 2023,
    car_color: 'оқ',
    body_type: 'Седан',
    license_plate: '30/A407KB',
    plate_kind: 'private' as const,
    owner_name: 'Қурбонов Асад',
    tech_passport: 'AAF 1234567',
    tech_passport_place: 'Самарқанд ш. ЙҲХБ',
    mileage: 36453,
    odometer_status: 'Исправен' as const,
    vin_code: 'XWB5M31BDCA084597',
    engine_number: '220490170',
    transmission_type: 'АКПП',
    camera_model: '',
    passport_match: true,
  };
  const errors = (patch: Record<string, unknown>) => {
    const r = step2Schema.safeParse({ ...valid, ...patch });
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
  };

  it('accepts a correct form, a custom colour and an engine number with letters', () => {
    expect(errors({})).toEqual([]);
    expect(errors({ car_color: 'хамелеон', engine_number: 'F16D3 123456' })).toEqual([]);
    expect(errors({ engine_number: '' })).toEqual([]);
  });

  it('rejects I/O/Q in VIN, a bad plate, one-word owner and empty issuer', () => {
    expect(errors({ vin_code: 'XWB5M31BDCA08459O' })).toEqual(['vin_code']);
    expect(errors({ license_plate: '123' })).toEqual(['license_plate']);
    expect(errors({ owner_name: 'Асад' })).toEqual(['owner_name']);
    expect(errors({ tech_passport_place: ' ' })).toEqual(['tech_passport_place']);
    expect(errors({ engine_number: 'двигатель' })).toEqual(['engine_number']);
  });
});

describe('step 1 schema', () => {
  const valid = {
    expert_id: 'e1',
    report_number: '30-1/09/07',
    report_date: '2026-09-30',
    application_date: '2026-09-29',
  };
  const errors = (patch: Record<string, unknown>) => {
    const r = step1Schema.safeParse({ ...valid, ...patch });
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  };

  it('number ДД-N/ММ/07 matching the report date', () => {
    expect(errors({})).toEqual([]);
    expect(errors({ report_number: '2024-001' })[0]).toContain('report_number: Формат');
    expect(errors({ report_number: '29-1/09/07' })[0]).toContain('30-…/09/…');
  });

  it('application date is not after the report date', () => {
    expect(errors({ application_date: '2026-10-01' })).toEqual([
      'application_date: Дата заявки не может быть позже даты заключения',
    ]);
  });
});
