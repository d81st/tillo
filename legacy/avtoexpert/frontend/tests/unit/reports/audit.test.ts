import { describe, expect, it } from 'vitest';
import { repairShareOfValue, TOTAL_LOSS_PCT } from '@/features/reports/lib/calculations';
import {
  mapReportToStep2,
  mapReportToStep3,
  mapReportToStep4,
  toApiStep2,
  toApiStep3,
  toApiStep4,
} from '@/features/reports/lib/reportMapper';
import { step2Schema } from '@/features/reports/schema/step2.schema';

describe('MBS-15 p. 104: total loss share', () => {
  it('is the repair cost as a percentage of the market value', () => {
    expect(TOTAL_LOSS_PCT).toBe(85);
    expect(repairShareOfValue(87_000_000, 100_000_000)).toBe(87);
    expect(repairShareOfValue(1, null)).toBeNull();
  });
});

describe('optional vehicle data, analog sources and workshops round-trip', () => {
  it('step 2: details are sent, empty values clear the field', () => {
    const step2 = mapReportToStep2({
      carModel: 'Chevrolet Cobalt',
      manufacturer: 'UzAuto Motors',
      engineVolume: 1485,
      paintType: 'металлик',
    });
    expect(step2).toMatchObject({ manufacturer: 'UzAuto Motors', engine_volume: 1485, seats: undefined });
    const api = step2 && toApiStep2(step2);
    expect(api).toMatchObject({ manufacturer: 'UzAuto Motors', engineVolume: 1485, seats: null, equipment: null });
  });

  it('step 2: rejects impossible engine and doors values', () => {
    const r = step2Schema.shape;
    expect(r.engine_volume.safeParse(1485).success).toBe(true);
    expect(r.engine_volume.safeParse(1.5).success).toBe(false);
    expect(r.doors.safeParse(9).success).toBe(false);
  });

  it('step 3: analog sources', () => {
    const step3 = mapReportToStep3({ productionStatus: 'В производстве', analog1Source: 'olx.uz/1' });
    expect(step3?.analog1_source).toBe('olx.uz/1');
    expect(step3 && toApiStep3(step3)).toMatchObject({ analog1Source: 'olx.uz/1', analog2Source: null });
  });

  it('step 4: workshops for the hourly rate', () => {
    const step4 = mapReportToStep4({
      hourlyRate: 42000,
      hourlySources: [{ name: 'Samavtotexxizmat', rate: 42000 }, { name: 'Avto Plus', rate: null }],
    });
    expect(step4?.hourly_sources).toEqual([
      { name: 'Samavtotexxizmat', rate: 42000 },
      { name: 'Avto Plus', rate: undefined },
    ]);
    expect(step4 && toApiStep4(step4).hourly_sources).toEqual([
      { name: 'Samavtotexxizmat', rate: 42000 },
      { name: 'Avto Plus', rate: null },
    ]);
  });
});
