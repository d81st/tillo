import { describe, expect, it } from 'vitest';
import { adminReportsQuerySchema } from '../../../src/modules/admin/admin.schemas.js';

describe('adminReportsQuerySchema', () => {
  it('accepts worker, dates and issue filters', () => {
    const q = adminReportsQuerySchema.parse({
      creator_id: '5fc8a701-5680-414e-b917-03458893ec5b',
      date_from: '2026-10-01',
      date_to: '2026-10-05',
      issue: 'edited',
      status: 'complete',
    });
    expect(q).toMatchObject({ page: 1, limit: 20, issue: 'edited', date_to: '2026-10-05' });
  });

  it('rejects a range that ends before it starts, bad dates and bad ids', () => {
    expect(adminReportsQuerySchema.safeParse({ date_from: '2026-10-05', date_to: '2026-10-01' }).success).toBe(false);
    expect(adminReportsQuerySchema.safeParse({ date_from: '05.10.2026' }).success).toBe(false);
    expect(adminReportsQuerySchema.safeParse({ creator_id: 'nope' }).success).toBe(false);
    expect(adminReportsQuerySchema.safeParse({ issue: 'deleted' }).success).toBe(false);
  });
});
