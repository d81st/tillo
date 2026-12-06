// One-off: recompute `reports.status` from the data for every report.
// Usage: cd backend && npx tsx scripts/recompute-status.ts
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.js';
import { reports } from '../src/db/schema.js';
import { statusFor } from '../src/modules/reports/reports.completeness.js';
import { reportRepository } from '../src/modules/reports/reports.repository.js';

const rows = await db.select().from(reports);
let changed = 0;
for (const row of rows) {
  const collections = await reportRepository.getStep4Collections(row.id);
  const photoRows = await reportRepository.listPhotosByReportId(row.id);
  const status = statusFor(row, {
    ...collections,
    photoCount: photoRows.length,
  });
  if (status !== row.status) {
    await db.update(reports).set({ status }).where(eq(reports.id, row.id));
    changed += 1;
  }
}
console.log(`reports: ${rows.length}, status changed: ${changed}`);
process.exit(0);
