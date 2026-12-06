import { eq, sql } from 'drizzle-orm';
import type { db } from '../../db/index.js';
import {
  materials,
  paintWorks,
  repairWorks,
  spareParts,
} from '../../db/schema.js';
import type { Step4Patch } from './reports.schema.js';

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const reportWorksRepository = {
  async replaceStep4Collections(
    tx: DbTransaction,
    reportId: string,
    data: Step4Patch,
  ) {
    if (data.repair_works !== undefined) {
      await tx.delete(repairWorks).where(eq(repairWorks.reportId, reportId));
      if (data.repair_works.length > 0) {
        await tx.insert(repairWorks).values(
          data.repair_works.map((work) => ({
            reportId,
            partName: work.part_name,
            kind: work.kind ?? 'repair',
            hours: work.hours ?? null,
            qty: work.qty ?? 1,
            normN: work.norm_n ?? null,
            partType: work.type ?? null,
            complexity: work.complexity ?? null,
            price: work.price ?? 0,
          })),
        );
      }
    }

    if (data.paint_works !== undefined) {
      await tx.delete(paintWorks).where(eq(paintWorks.reportId, reportId));
      if (data.paint_works.length > 0) {
        await tx.insert(paintWorks).values(
          data.paint_works.map((work) => ({
            reportId,
            partName: work.part_name,
            paintHours: work.paint_hours ?? null,
            polishHours: work.polish_hours ?? null,
            paintPrice: work.paint_price ?? 0,
            polishPrice: work.polish_price ?? 0,
          })),
        );
      }
    }

    if (data.spare_parts !== undefined) {
      await tx.delete(spareParts).where(eq(spareParts.reportId, reportId));
      if (data.spare_parts.length > 0) {
        await tx.insert(spareParts).values(
          data.spare_parts.map((part) => ({
            reportId,
            name: part.name,
            qty: part.qty,
            price: part.price,
          })),
        );
      }
    }

    if (data.materials !== undefined) {
      await tx.delete(materials).where(eq(materials.reportId, reportId));
      if (data.materials.length > 0) {
        await tx.insert(materials).values(
          data.materials.map((material) => ({
            reportId,
            name: material.name,
            qty: material.qty,
            unit: material.unit ?? null,
            price: material.price,
          })),
        );
      }
    }
  },

  /**
   * Пересчитывает суммы работ с нормо-часами: часы × количество × нормо-час
   * заключения. Сервер — единственный источник сумм, присланные клиентом
   * цены таких строк перезаписываются. Строки без часов (ручная сумма) не
   * меняются. Округление `numeric` — до сума, половина вверх, как `Math.round`.
   */
  async repriceWorks(tx: DbTransaction, reportId: string) {
    await tx.execute(sql`
      UPDATE repair_works rw
      SET price = round((rw.hours * coalesce(rw.qty, 1) * coalesce(r.hourly_rate, 0))::numeric)
      FROM reports r
      WHERE rw.report_id = r.id AND r.id = ${reportId} AND rw.hours IS NOT NULL`);
    await tx.execute(sql`
      UPDATE paint_works pw
      SET paint_price = CASE WHEN pw.paint_hours IS NULL THEN pw.paint_price
            ELSE round((pw.paint_hours * coalesce(r.hourly_rate, 0))::numeric) END,
          polish_price = CASE WHEN pw.polish_hours IS NULL THEN pw.polish_price
            ELSE round((pw.polish_hours * coalesce(r.hourly_rate, 0))::numeric) END
      FROM reports r
      WHERE pw.report_id = r.id AND r.id = ${reportId}`);
  },
};
