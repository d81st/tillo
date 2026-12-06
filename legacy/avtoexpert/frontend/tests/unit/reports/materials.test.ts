import { describe, expect, it } from 'vitest';
import { calcMaterialsTotal } from '@/features/reports/lib/calculations';
import { mapReportToStep4 } from '@/features/reports/lib/reportMapper';
import { materialSchema } from '@/features/reports/schema/step4.schema';

describe('materials with decimal quantity and unit', () => {
  it('accepts 0.6 kg and rejects zero', () => {
    expect(materialSchema.safeParse({ name: 'Грунтовка', qty: 0.6, unit: 'кг', price: 100000 }).success).toBe(true);
    expect(materialSchema.safeParse({ name: 'Грунтовка', qty: 0, unit: 'кг', price: 100000 }).success).toBe(false);
  });

  it('rounds the total to whole sum like the server', () => {
    expect(
      calcMaterialsTotal([
        { name: 'Растворитель', qty: 0.3, unit: 'литр', price: 15005 },
        { name: 'Полирол', qty: 0.5, unit: 'кг', price: 400000 },
      ]),
    ).toBe(204502);
  });

  it('hydrates unit and fractional quantity from the server', () => {
    const step4 = mapReportToStep4({
      hourlyRate: 42000,
      materials: [{ name: 'Грунтовка', qty: 0.6, unit: 'кг', price: 100000 }],
    });
    expect(step4?.materials[0]).toEqual({ name: 'Грунтовка', qty: 0.6, unit: 'кг', price: 100000 });
  });
});
