import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  REQUIRED_FIELDS,
  statusFor,
} from '../../../src/modules/reports/reports.completeness';

/**
 * statusFor === 'complete' exactly when every required field is filled and at
 * least one repair work exists, for any subset of filled fields.
 */
describe('statusFor', () => {
  const keys = [...new Set(REQUIRED_FIELDS.map(([key]) => key))];

  it('is complete iff all required fields are filled and repair_works is non-empty', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...keys)),
        fc.nat({ max: 3 }),
        (filledKeys, worksCount) => {
          // Акт осмотра заполнен: проверяем только обязательные поля и работы.
          const report: Record<string, unknown> = {
            damages: [{ part: 'Капот', damage: 'эзилган (ботиқ)' }],
          };
          for (const key of filledKeys) report[key] = 1;
          const collections = {
            repairWorksList: Array.from({ length: worksCount }, () => ({})),
          };
          const expected =
            filledKeys.length === keys.length && worksCount > 0
              ? 'complete'
              : 'incomplete';
          expect(statusFor(report, collections)).toBe(expected);
        },
      ),
    );
  });
});
