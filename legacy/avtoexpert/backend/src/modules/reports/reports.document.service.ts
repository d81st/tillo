import { conflict } from '../../common/errors/httpError.js';
import {
  NORM_COLUMN_LABELS,
  NORM_COLUMNS,
  normColumnFor,
} from '../reference/index.js';
import { documentCache, RENDER_LIMIT } from './reports.cache.js';
import {
  buildPhotoScope,
  type Damage,
  DocGenerator,
  type ReportData,
} from './reports.document.js';
import { reportEventService } from './reports.events.js';
import type { PhotoSlotScope } from './reports.photo.slots.js';
import { reportRepository } from './reports.repository.js';
import { loadContent } from './reports.status.js';
import {
  computeReportTotals,
  type ReportTotals,
  type TotalsCollections,
} from './reports.totals.js';
import { CAR_CLASSES } from './reports.valuation.js';

export type StreamDownloadResult = { buffer: Buffer; filename: string };

type ReportRow = Awaited<ReturnType<typeof reportRepository.getOwnedReport>>;
type Step4Collections = Awaited<
  ReturnType<typeof reportRepository.getStep4Collections>
>;

const str = (v: string | null | undefined) => v || '';
const num = (v: number | null | undefined) => v || 0;

/** Чьи нормы времени применены (для списка литературы). */
function normsModelLabel(report: ReportRow): string {
  const manual = NORM_COLUMNS.find((c) => c === report.normColumn);
  if (manual) return NORM_COLUMN_LABELS[manual];
  const carClass = CAR_CLASSES.find((c) => c === report.carClass) ?? null;
  const choice = normColumnFor(report.carModel, carClass);
  if (!choice) return '';
  return choice.byAnalog ? `${choice.label} (аналог по классу)` : choice.label;
}

/** Pure mapping from the persisted report state to the document render input. */
function buildReportData(
  report: ReportRow,
  collections: Step4Collections,
  expert: { fullName: string },
  totals: ReportTotals,
  photoScope: PhotoSlotScope,
): ReportData {
  return {
    expertName: expert.fullName,
    reportNumber: str(report.reportNumber),
    reportDate: report.reportDate,
    applicationDate: report.applicationDate,
    carModel: str(report.carModel),
    carYear: num(report.carYear),
    damages: Array.isArray(report.damages) ? (report.damages as Damage[]) : [],
    carColor: str(report.carColor),
    bodyType: str(report.bodyType),
    licensePlate: str(report.licensePlate),
    ownerName: str(report.ownerName),
    techPassport: str(report.techPassport),
    techPassportPlace: str(report.techPassportPlace),
    mileage: num(report.mileage),
    odometerStatus: str(report.odometerStatus),
    vinCode: str(report.vinCode),
    engineNumber: str(report.engineNumber),
    transmissionType: str(report.transmissionType),
    cameraModel: str(report.cameraModel),
    productionStatus: str(report.productionStatus),
    analog1Mileage: num(report.analog1Mileage),
    analog1Price: num(report.analog1Price),
    analog2Mileage: num(report.analog2Mileage),
    analog2Price: num(report.analog2Price),
    analog3Mileage: num(report.analog3Mileage),
    analog3Price: num(report.analog3Price),
    factoryPrice: num(report.factoryPrice),
    bargainPct: report.bargainPct ?? null,
    carClass: str(report.carClass),
    wearCondition: report.wearCondition ?? null,
    hourlyRate: num(report.hourlyRate),
    normsModel: normsModelLabel(report),
    details: {
      manufacturer: report.manufacturer,
      modification: report.modification,
      equipment: report.equipment,
      seats: report.seats,
      doors: report.doors,
      engineVolume: report.engineVolume,
      enginePower: report.enginePower,
      engineCylinders: report.engineCylinders,
      paintType: report.paintType,
    },
    analogSources: [
      str(report.analog1Source),
      str(report.analog2Source),
      str(report.analog3Source),
    ],
    hourlySources: Array.isArray(report.hourlySources)
      ? (report.hourlySources as { name: string; rate?: number | null }[])
      : [],
    repairWorks: collections.repairWorksList,
    paintWorks: collections.paintWorksList,
    spareParts: collections.sparePartsList,
    materials: collections.materialsList,
    totals,
    photoSlots: photoScope,
  };
}

/** Loads the report with its step-4 collections and throws 409 if it is incomplete. */
async function loadCompleteReport(creatorId: string, reportId: string) {
  const { report, collections, missing, hash } = await loadContent(
    reportId,
    creatorId,
  );
  if (missing.length > 0) {
    throw conflict('report_not_complete', {
      report_id: reportId,
      missing_fields: missing,
    });
  }
  const expert = await reportRepository.getExpertByCreator(
    report.expertId,
    creatorId,
  );
  if (!expert) {
    throw conflict('report_not_complete', {
      report_id: reportId,
      reason: 'expert_missing',
    });
  }
  return { report, collections, expert, hash };
}

function calculateTotals(
  report: Record<string, unknown>,
  collections: TotalsCollections,
): ReportTotals {
  return computeReportTotals(report, collections);
}

function generatedReportFilename(
  reportId: string,
  reportNumber: string | null,
) {
  const safeNumber = (reportNumber || 'report').replace(/[^\w.-]+/g, '_');
  return `report_${safeNumber}_${reportId}.docx`;
}

export const reportDocumentService = {
  calculateTotals,
  getGeneratedReportFilename: generatedReportFilename,
  /**
   * Checks the report is complete, stores the grand total and returns the
   * download URL. Kept for backwards compatibility: the document itself is
   * rendered on demand by `streamDownload`, and the status is derived from the
   * data rather than set here.
   */
  async finalizeAndGenerate(creatorId: string, reportId: string) {
    const { report, collections } = await loadCompleteReport(
      creatorId,
      reportId,
    );
    const totals = calculateTotals(report, collections);
    await reportRepository.saveGrandTotal(
      reportId,
      creatorId,
      totals.grandTotal,
    );

    return {
      status: 'complete',
      download_url: `/api/reports/${reportId}/download`,
      filename: generatedReportFilename(reportId, report.reportNumber),
      grand_total: Math.round(totals.grandTotal),
    };
  },

  /**
   * Документ .docx по текущему состоянию заключения. Неизменённое заключение
   * отдаётся готовым из памяти; новая сборка — не чаще {@link RENDER_LIMIT}
   * раз в минуту на сотрудника (`reports.cache.ts`).
   */
  async streamDownload(
    creatorId: string,
    reportId: string,
    options: { markIssued: boolean; actorId?: string } = { markIssued: true },
  ): Promise<StreamDownloadResult> {
    const { report, collections, expert, hash } = await loadCompleteReport(
      creatorId,
      reportId,
    );
    const actorId = options.actorId ?? creatorId;
    const { buffer } = await documentCache.getOrRender(
      reportId,
      hash,
      actorId,
      async () => {
        const totals = calculateTotals(report, collections);
        const reportData = buildReportData(
          report,
          collections,
          expert,
          totals,
          await buildPhotoScope(reportId),
        );
        return new DocGenerator().generateDocument(reportData);
      },
    );
    // Документ выдан: дальнейшие правки покажут «Изменено после скачивания».
    if (options.markIssued) await reportRepository.markIssued(reportId, hash);
    await reportEventService.recordDownload({
      reportId,
      reportNumber: report.reportNumber,
      actorId,
      ownerId: creatorId,
      // Скачивание администратором — проверка, не выдача клиенту.
      issued: options.markIssued,
    });
    const filename = generatedReportFilename(reportId, report.reportNumber);
    return { buffer, filename };
  },
};
