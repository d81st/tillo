import { describe, expect, it } from 'vitest';
import {
  REQUIRED_FIELDS,
  isReportComplete,
  missingFields,
  statusFor,
} from '../../../src/modules/reports/reports.completeness';

function completeReport(): Record<string, unknown> {
  return {
    expertId: 'expert-1',
    reportNumber: 'R-001',
    reportDate: new Date('2026-01-01'),
    applicationDate: new Date('2026-01-01'),
    carModel: 'Lada',
    carYear: 2020,
    carColor: 'white',
    bodyType: 'sedan',
    licensePlate: 'A001AA',
    ownerName: 'Ivanov',
    techPassport: 'AAF 1234567',
    techPassportPlace: 'Самарқанд ш. ЙҲХБ',
    mileage: 36_453,
    odometerStatus: 'ok',
    vinCode: 'XWB5M31BDCA084597',
    productionStatus: 'В производстве',
    analog1Mileage: 1,
    analog1Price: 1,
    analog2Mileage: 1,
    analog2Price: 1,
    analog3Mileage: 1,
    analog3Price: 1,
    factoryPrice: 150_000_000,
    bargainPct: 95,
    carClass: 'D',
    hourlyRate: 500,
    damages: [{ part: 'Олд бампер', damage: 'деформацияланган' }],
  };
}

const withWorks = { repairWorksList: [{ price: 1 }] };

describe('completeness', () => {
  it('a fully filled report has no missing fields', () => {
    expect(missingFields(completeReport(), withWorks)).toEqual([]);
    expect(isReportComplete(completeReport(), withWorks)).toBe(true);
    expect(statusFor(completeReport(), withWorks)).toBe('complete');
  });

  it.each(REQUIRED_FIELDS.map(([key, label]) => [key, label]))(
    'clearing %s reports label %s',
    (key, label) => {
      for (const empty of [null, undefined, '']) {
        const report = { ...completeReport(), [key]: empty };
        expect(missingFields(report, withWorks)).toEqual([label]);
        expect(statusFor(report, withWorks)).toBe('incomplete');
      }
    },
  );

  it('a discontinued model needs 2 analogs only when TQY is entered', () => {
    const report = {
      ...completeReport(),
      productionStatus: 'Снят с производства',
      productionStopYear: 2020,
      analog1Price: null,
      analog2Price: null,
      analog3Price: null,
    };
    expect(missingFields(report, withWorks)).toEqual([]);
    const tqy = { elements: [{ code: '1', action: 'repair2' }] };
    expect(missingFields({ ...report, tqy }, withWorks)).toEqual(['analogs']);
    expect(missingFields({ ...report, tqy: { ...tqy, excluded: true } }, withWorks)).toEqual([]);
  });

  it('a model in production needs 3 analogs (2 for an imported car)', () => {
    const report = { ...completeReport(), analog3Price: null };
    expect(missingFields(report, withWorks)).toEqual(['analogs']);
    expect(missingFields({ ...report, isLocal: false }, withWorks)).toEqual([]);
  });

  it('a model in production needs the new-car price and the bargaining coefficient', () => {
    const report = { ...completeReport(), factoryPrice: 0, bargainPct: null };
    expect(missingFields(report, withWorks)).toEqual(['factory_price', 'bargain_pct']);
  });

  it('a discontinued model needs the stop year instead of analogs', () => {
    const report = {
      ...completeReport(),
      productionStatus: 'Снят с производства',
      analog1Price: null,
      analog2Price: null,
      analog3Price: null,
      factoryPrice: null,
      bargainPct: null,
    };
    expect(missingFields(report, withWorks)).toEqual(['production_stop_year']);
    expect(missingFields({ ...report, productionStopYear: 2015 }, withWorks)).toEqual([]);
  });

  it('строчный VIN из базы остаётся заполненным', () => {
    const report = { ...completeReport(), vinCode: 'xwb5m31bdca084597' };
    expect(missingFields(report, withWorks)).not.toContain('vin_code');
    expect(isReportComplete(report, withWorks)).toBe(true);
  });

  it('строчный техпаспорт из базы остаётся заполненным', () => {
    const report = { ...completeReport(), techPassport: 'aaf 1234567' };
    expect(missingFields(report, withWorks)).not.toContain('tech_passport');
    expect(isReportComplete(report, withWorks)).toBe(true);
  });

  it('неверные значения считаются незаполненными', () => {
    const bad = {
      ...completeReport(),
      techPassport: 'FFFFY66554',
      vinCode: 'VIN123',
      hourlyRate: 0,
      mileage: 0,
    };
    expect(missingFields(bad, withWorks).sort()).toEqual(
      ['hourly_rate', 'mileage', 'tech_passport', 'vin_code'].sort(),
    );
    expect(statusFor(bad, withWorks)).toBe('incomplete');
  });

  it('mileage is required only with a working odometer', () => {
    const report = { ...completeReport(), mileage: null };
    expect(missingFields(report, withWorks)).toEqual(['mileage']);
    expect(missingFields({ ...report, odometerStatus: 'Неисправен' }, withWorks)).toEqual([]);
  });

  it('requires at least one repair work when collections are provided', () => {
    expect(missingFields(completeReport(), { repairWorksList: [] })).toEqual([
      'repair_works',
    ]);
    expect(missingFields(completeReport())).toEqual([]);
  });

  it('requires at least one damage from the inspection', () => {
    expect(missingFields({ ...completeReport(), damages: [] })).toEqual(['damages']);
    expect(missingFields({ ...completeReport(), damages: null })).toEqual(['damages']);
  });

  it('requires at least one photo when the photo count is provided', () => {
    const works = { repairWorksList: [{}] };
    expect(missingFields(completeReport(), { ...works, photoCount: 0 })).toEqual([
      'photos',
    ]);
    expect(missingFields(completeReport(), { ...works, photoCount: 1 })).toEqual([]);
  });
});
