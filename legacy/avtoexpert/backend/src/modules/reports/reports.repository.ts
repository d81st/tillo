import {
  and,
  desc,
  eq,
  getTableColumns,
  gte,
  ilike,
  isNotNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  badRequest,
  conflict,
  notFound,
} from '../../common/errors/httpError.js';
import { db } from '../../db/index.js';
import {
  creators,
  experts,
  materials,
  paintWorks,
  repairWorks,
  reports,
  spareParts,
} from '../../db/schema.js';
import type { ReportStatus } from './reports.completeness.js';
import { reportPhotoRepository } from './reports.photo.repository.js';
import {
  type Step4Input,
  type Step4Patch,
  step4PatchSchema,
} from './reports.schema.js';
import { reportWorksRepository } from './reports.works.repository.js';

export const reportRepository = {
  async getOwnedReport(reportId: string, creatorId: string) {
    const [report] = await db
      .select()
      .from(reports)
      .where(and(eq(reports.id, reportId), eq(reports.creatorId, creatorId)))
      .limit(1);

    if (!report) {
      throw notFound('Report not found');
    }

    return report;
  },

  async getReportById(reportId: string) {
    const [report] = await db
      .select()
      .from(reports)
      .where(eq(reports.id, reportId))
      .limit(1);

    return report ?? null;
  },

  async createReport(
    creatorId: string,
    data: {
      expert_id: string;
      report_number: string;
      report_date: Date;
      application_date: Date;
    },
  ) {
    const [newReport] = await db
      .insert(reports)
      .values({
        creatorId,
        expertId: data.expert_id,
        reportNumber: data.report_number,
        reportDate: data.report_date,
        applicationDate: data.application_date,
        status: 'incomplete',
        currentStep: 1,
      })
      .returning();

    return newReport;
  },

  /** Шаг 1 существующего заключения: эксперт, номер и даты. Шаг не меняется. */
  async saveStep1(
    id: string,
    creatorId: string,
    data: {
      expert_id: string;
      report_number: string;
      report_date: Date;
      application_date: Date;
    },
  ) {
    const [updatedReport] = await db
      .update(reports)
      .set({
        expertId: data.expert_id,
        reportNumber: data.report_number,
        reportDate: data.report_date,
        applicationDate: data.application_date,
        updatedAt: new Date(),
      })
      .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)))
      .returning();

    if (!updatedReport) {
      throw notFound('Report not found');
    }

    return updatedReport;
  },

  async saveStep2(
    id: string,
    creatorId: string,
    data: Record<string, unknown>,
  ) {
    const [updatedReport] = await db
      .update(reports)
      .set({ ...data, currentStep: 2, updatedAt: new Date() })
      .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)))
      .returning();

    if (!updatedReport) {
      throw notFound('Report not found');
    }

    return updatedReport;
  },

  async saveStep3(
    id: string,
    creatorId: string,
    data: Record<string, unknown>,
  ) {
    const [updatedReport] = await db
      .update(reports)
      .set({ ...data, currentStep: 3, updatedAt: new Date() })
      .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)))
      .returning();

    if (!updatedReport) {
      throw notFound('Report not found');
    }

    return updatedReport;
  },

  async saveStep4(id: string, creatorId: string, data: Step4Input) {
    await db.transaction(async (tx) => {
      const [updatedReport] = await tx
        .update(reports)
        .set({
          hourlyRate: data.hourly_rate,
          normColumn: data.norm_column ?? null,
          tqy: data.tqy ?? null,
          hourlySources: data.hourly_sources ?? null,
          damages: data.damages,
          currentStep: 4,
          updatedAt: new Date(),
        })
        .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)))
        .returning();

      if (!updatedReport) {
        throw notFound('Report not found');
      }

      await reportRepository.replaceStep4Collections(tx, id, data);
      await reportRepository.repriceWorks(tx, id);
    });
  },

  async saveStep5(id: string, creatorId: string) {
    const [updatedReport] = await db
      .update(reports)
      .set({ currentStep: 5, updatedAt: new Date() })
      .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)))
      .returning();

    if (!updatedReport) {
      throw notFound('Report not found');
    }

    return updatedReport;
  },

  async autosave(
    id: string,
    creatorId: string,
    payload: Record<string, unknown>,
  ): Promise<{ version: number }> {
    return db.transaction(async (tx) => {
      const reportUpdates = reportRepository.getUpdatePayload(payload);
      const hasStep4Payload =
        payload.hourly_rate !== undefined ||
        payload.norm_column !== undefined ||
        payload.tqy !== undefined ||
        payload.damages !== undefined ||
        payload.hourly_sources !== undefined ||
        payload.repair_works !== undefined ||
        payload.paint_works !== undefined ||
        payload.spare_parts !== undefined ||
        payload.materials !== undefined;
      let step4Data: Step4Patch | null = null;
      if (hasStep4Payload) {
        // Неверная строка черновика — ответ 400 с полями, а не ошибка 500.
        const parsed = step4PatchSchema.safeParse(payload);
        if (!parsed.success) {
          throw badRequest('Проверьте отмеченные поля', parsed.error);
        }
        step4Data = parsed.data;
      }

      // Optimistic concurrency control. When the client supplies
      // `version`, the UPDATE is conditional on the row still being at that
      // version; the version is incremented atomically as part of the same
      // statement so two concurrent autosaves cannot both succeed. The
      // payload's `version` is consumed here and never reaches the column
      // allow-list, so it cannot leak into `getUpdatePayload`.
      const clientVersion =
        typeof payload.version === 'number' ? payload.version : undefined;

      const updateConditions = [
        eq(reports.id, id),
        eq(reports.creatorId, creatorId),
      ];
      if (clientVersion !== undefined) {
        updateConditions.push(eq(reports.version, clientVersion));
      }

      const [updatedReport] = await tx
        .update(reports)
        .set({
          ...reportUpdates,
          ...(step4Data?.hourly_rate !== undefined
            ? { hourlyRate: step4Data.hourly_rate }
            : {}),
          ...(step4Data?.norm_column !== undefined
            ? { normColumn: step4Data.norm_column }
            : {}),
          ...(step4Data?.tqy !== undefined ? { tqy: step4Data.tqy } : {}),
          ...(step4Data?.damages !== undefined
            ? { damages: step4Data.damages }
            : {}),
          ...(step4Data?.hourly_sources !== undefined
            ? { hourlySources: step4Data.hourly_sources }
            : {}),
          version: sql`${reports.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(...updateConditions))
        .returning({ version: reports.version });

      if (!updatedReport) {
        // Disambiguate "stale version" from "missing report": if the client
        // supplied a `version`, look up the row scoped to the same creator.
        // A row that exists but has a different version → 409 with
        // `current_version`. Anything else (no row, wrong owner) → 404, which
        // preserves the legacy behaviour for forced autosaves and avoids
        // leaking existence of reports owned by other creators.
        if (clientVersion !== undefined) {
          const [currentRow] = await tx
            .select({ version: reports.version })
            .from(reports)
            .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)))
            .limit(1);
          if (currentRow) {
            throw conflict('Autosave version conflict', {
              current_version: currentRow.version,
            });
          }
        }
        throw notFound('Report not found');
      }

      if (step4Data) {
        await reportRepository.replaceStep4Collections(tx, id, step4Data);
        await reportRepository.repriceWorks(tx, id);
      }

      return { version: updatedReport.version };
    });
  },

  /**
   * Запчасти из прошлых заключений офиса: по каждому названию (без учёта
   * регистра) последняя цена — сначала у той же модели, иначе у любой.
   */
  async sparePartHistory(model: string | undefined, limit: number) {
    const result = await db.execute<{
      name: string;
      price: number;
      car_model: string | null;
      used_at: Date | null;
    }>(sql`
      SELECT DISTINCT ON (lower(trim(${spareParts.name})))
        trim(${spareParts.name}) AS name,
        ${spareParts.price} AS price,
        ${reports.carModel} AS car_model,
        ${reports.updatedAt} AS used_at
      FROM ${spareParts}
      JOIN ${reports} ON ${reports.id} = ${spareParts.reportId}
      WHERE ${spareParts.price} > 0 AND trim(${spareParts.name}) <> ''
      ORDER BY lower(trim(${spareParts.name})),
        (${reports.carModel} = ${model ?? ''}) DESC,
        ${reports.updatedAt} DESC NULLS LAST
      LIMIT ${limit}
    `);
    return result.rows.map((r) => ({
      name: r.name,
      price: Number(r.price),
      carModel: r.car_model,
      usedAt: r.used_at,
    }));
  },

  /** Есть ли у другого заключения офиса такой же номер. */
  async isReportNumberTaken(reportNumber: string, excludeId?: string) {
    const conditions = [eq(reports.reportNumber, reportNumber)];
    if (excludeId) conditions.push(ne(reports.id, excludeId));
    const [row] = await db
      .select({ id: reports.id })
      .from(reports)
      .where(and(...conditions))
      .limit(1);
    return Boolean(row);
  },

  /** Номера всех заключений офиса на дату (кроме `excludeId`). */
  async listReportNumbersOn(date: string, excludeId?: string) {
    // Диапазон суток, а не `::date`: так работает индекс по дате заключения.
    const conditions = [
      sql`${reports.reportDate} >= ${date}::date`,
      sql`${reports.reportDate} < ${date}::date + 1`,
    ];
    if (excludeId) conditions.push(ne(reports.id, excludeId));
    const rows = await db
      .select({ reportNumber: reports.reportNumber })
      .from(reports)
      .where(and(...conditions));
    return rows.map((r) => r.reportNumber ?? '');
  },

  async listReports(
    creatorId: string | undefined,
    query: {
      page: number;
      limit: number;
      search?: string;
      status?: string;
      /** Дата заключения, 'YYYY-MM-DD', включительно. */
      dateFrom?: string;
      dateTo?: string;
      issue?: 'issued' | 'edited';
    },
    options: { withCreatorName?: boolean } = {},
  ) {
    const { page, limit, search, status, dateFrom, dateTo, issue } = query;
    const offset = (page - 1) * limit;

    const conditions = [];
    if (creatorId) {
      conditions.push(eq(reports.creatorId, creatorId));
    }
    if (status) {
      conditions.push(eq(reports.status, status));
    }
    if (dateFrom) {
      conditions.push(
        gte(reports.reportDate, new Date(`${dateFrom}T00:00:00`)),
      );
    }
    if (dateTo) {
      const next = new Date(`${dateTo}T00:00:00`);
      next.setDate(next.getDate() + 1);
      conditions.push(lt(reports.reportDate, next));
    }
    if (issue === 'issued') {
      conditions.push(isNotNull(reports.issuedAt));
    } else if (issue === 'edited') {
      conditions.push(
        and(
          isNotNull(reports.issuedHash),
          isNotNull(reports.contentHash),
          ne(reports.issuedHash, reports.contentHash),
        ) as SQL,
      );
    }
    if (search) {
      const searchPattern = `%${search}%`;
      const searchCondition = or(
        ilike(reports.reportNumber, searchPattern),
        ilike(reports.licensePlate, searchPattern),
        ilike(reports.ownerName, searchPattern),
      );
      if (searchCondition) conditions.push(searchCondition);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [{ count }] = await db
      .select({ count: sql<string>`count(*)` })
      .from(reports)
      .where(whereClause);

    const total = Number(count);

    // Имя работника — для админки, где видны заключения всех.
    const result = await db
      .select({
        ...getTableColumns(reports),
        creatorName: options.withCreatorName
          ? creators.fullName
          : sql<string | null>`null`,
      })
      .from(reports)
      .leftJoin(creators, eq(creators.id, reports.creatorId))
      .where(whereClause)
      .orderBy(desc(reports.updatedAt))
      .limit(limit)
      .offset(offset);

    return {
      data: result,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  async deleteReport(id: string, creatorId: string) {
    const [deletedReport] = await db
      .delete(reports)
      .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)))
      .returning();

    if (!deletedReport) {
      throw notFound('Report not found');
    }

    return deletedReport;
  },

  async getStep4Collections(id: string) {
    const [repairWorksList, paintWorksList, sparePartsList, materialsList] =
      await Promise.all([
        db.select().from(repairWorks).where(eq(repairWorks.reportId, id)),
        db.select().from(paintWorks).where(eq(paintWorks.reportId, id)),
        db.select().from(spareParts).where(eq(spareParts.reportId, id)),
        db.select().from(materials).where(eq(materials.reportId, id)),
      ]);

    return { repairWorksList, paintWorksList, sparePartsList, materialsList };
  },

  async setStatus(id: string, status: ReportStatus) {
    await db
      .update(reports)
      .set({ status, updatedAt: new Date() })
      .where(eq(reports.id, id));
  },

  /** Новый отпечаток содержимого (и статус, если изменился). */
  async setContentState(
    id: string,
    state: { status: ReportStatus; contentHash: string },
    options: { keepChangedAt?: boolean } = {},
  ) {
    const now = new Date();
    await db
      .update(reports)
      .set({
        status: state.status,
        contentHash: state.contentHash,
        ...(options.keepChangedAt
          ? {}
          : { contentChangedAt: now, updatedAt: now }),
      })
      .where(eq(reports.id, id));
    return now;
  },

  /** Отпечаток скачанного документа по новой формуле (содержимое то же). */
  async setIssuedHash(id: string, issuedHash: string) {
    await db.update(reports).set({ issuedHash }).where(eq(reports.id, id));
  },

  /** Заключения создателя с этим экспертом (ФИО эксперта есть в документе). */
  async listReportIdsByExpert(expertId: string, creatorId: string) {
    const rows = await db
      .select({ id: reports.id })
      .from(reports)
      .where(
        and(eq(reports.expertId, expertId), eq(reports.creatorId, creatorId)),
      );
    return rows.map((r) => r.id);
  },

  /** Документ скачан: запомнить, с какими данными. */
  async markIssued(id: string, contentHash: string) {
    await db
      .update(reports)
      .set({ contentHash, issuedHash: contentHash, issuedAt: new Date() })
      .where(eq(reports.id, id));
  },

  /** Persists the computed grand total and marks the wizard as finished (step 5). */
  async saveGrandTotal(id: string, creatorId: string, grandTotal: number) {
    await db
      .update(reports)
      .set({
        currentStep: 5,
        grandTotal: Math.round(grandTotal),
        updatedAt: new Date(),
      })
      .where(and(eq(reports.id, id), eq(reports.creatorId, creatorId)));
  },

  ...reportPhotoRepository,

  // Expert ownership check
  async getCreatorName(creatorId: string) {
    const [row] = await db
      .select({ fullName: creators.fullName })
      .from(creators)
      .where(eq(creators.id, creatorId))
      .limit(1);
    return row?.fullName ?? null;
  },

  async getExpertByCreator(expertId: string, creatorId: string) {
    const [expert] = await db
      .select()
      .from(experts)
      .where(and(eq(experts.id, expertId), eq(experts.creatorId, creatorId)))
      .limit(1);
    return expert ?? null;
  },

  // Internal helpers
  getUpdatePayload(data: Record<string, unknown>) {
    const allowedFields = [
      'carModel',
      'carYear',
      'carColor',
      'bodyType',
      'licensePlate',
      'ownerName',
      'techPassport',
      'techPassportPlace',
      'mileage',
      'odometerStatus',
      'mileageByMethod',
      'vinCode',
      'engineNumber',
      'transmissionType',
      'cameraModel',
      'passportMatch',
      'productionStatus',
      'analog1Mileage',
      'analog1Price',
      'analog2Mileage',
      'analog2Price',
      'analog3Mileage',
      'analog3Price',
      'factoryPrice',
      'bargainPct',
      'productionStopYear',
      'carClass',
      'carLengthM',
      'isLocal',
      'usageType',
      'regionType',
      'partsDiscontinued',
      'priorAccidents',
      'manyOwners',
      'economicWearPct',
      'manualWearPct',
      'wearCondition',
      'manufacturer',
      'modification',
      'equipment',
      'seats',
      'doors',
      'engineVolume',
      'enginePower',
      'engineCylinders',
      'paintType',
      'analog1Source',
      'analog2Source',
      'analog3Source',
    ] as const;

    return Object.fromEntries(
      allowedFields
        .filter((field) => data[field] !== undefined)
        .map((field) => [field, data[field]]),
    );
  },

  ...reportWorksRepository,
};
