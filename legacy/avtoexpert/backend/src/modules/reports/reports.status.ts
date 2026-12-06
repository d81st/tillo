import { missingFields, type ReportStatus } from './reports.completeness.js';
import { reportEventService } from './reports.events.js';
import { contentHash, editedAfterIssue } from './reports.hash.js';
import { reportRepository } from './reports.repository.js';
import { computeReportTotals, type ReportTotals } from './reports.totals.js';

/** Заключение со всем, что попадает в документ, и отпечатком содержимого. */
export async function loadContent(reportId: string, creatorId: string) {
  const report = await reportRepository.getOwnedReport(reportId, creatorId);
  const [collections, photoRows] = await Promise.all([
    reportRepository.getStep4Collections(reportId),
    reportRepository.listPhotosByReportIdOrderedByPosition(reportId),
  ]);
  const missing = missingFields(report, {
    ...collections,
    photoCount: photoRows.length,
  });
  const expert = report.expertId
    ? await reportRepository.getExpertByCreator(report.expertId, creatorId)
    : null;
  const parts = { report, collections, photos: photoRows };
  const hash = contentHash({ ...parts, expertName: expert?.fullName ?? null });
  // Отпечаток до того, как в него вошло ФИО эксперта (05.10.2026).
  const legacyHash = contentHash(parts);
  return { report, collections, missing, hash, legacyHash };
}

/**
 * Пересчитывает статус и отпечаток содержимого после каждого изменения данных
 * и возвращает сводку (что осталось, итоги, изменено ли после скачивания):
 * клиент берёт её из ответа и не запрашивает `/summary` отдельно.
 */
export async function recomputeStatus(
  reportId: string,
  creatorId: string,
  options: { logEdit?: boolean } = {},
) {
  const { report, collections, missing, hash, legacyHash } = await loadContent(
    reportId,
    creatorId,
  );
  const status: ReportStatus = missing.length === 0 ? 'complete' : 'incomplete';
  // Скачанный по прежней формуле отпечатка и не менявшийся документ — не
  // «изменён»: переводим его отпечаток на новую формулу.
  let issuedHash = report.issuedHash;
  if (issuedHash !== null && issuedHash === legacyHash && issuedHash !== hash) {
    issuedHash = hash;
    await reportRepository.setIssuedHash(reportId, hash);
  }
  let contentChangedAt = report.contentChangedAt;
  const unchanged =
    report.contentHash === hash || report.contentHash === legacyHash;
  if (!unchanged) {
    contentChangedAt = await reportRepository.setContentState(reportId, {
      status,
      contentHash: hash,
    });
    // Содержимое изменилось — в журнал «изменил». Первый расчёт отпечатка
    // (только что созданное заключение) правкой не считается. Менять
    // заключение может только его владелец (`workerOnly`).
    if (report.contentHash !== null && options.logEdit !== false) {
      await reportEventService.recordEdit({
        reportId,
        reportNumber: report.reportNumber,
        actorId: creatorId,
        ownerId: creatorId,
      });
    }
  } else if (report.contentHash !== hash) {
    await reportRepository.setContentState(
      reportId,
      { status, contentHash: hash },
      { keepChangedAt: true },
    );
  } else if (report.status !== status) {
    await reportRepository.setStatus(reportId, status);
  }
  return {
    status,
    missing,
    totals: totalsSummary(computeReportTotals(report, collections)),
    issuedAt: report.issuedAt,
    contentChangedAt,
    editedAfterIssue: editedAfterIssue({ issuedHash, contentHash: hash }),
  };
}

/** Итоги для клиента: суммы и проценты без промежуточных данных расчёта. */
function totalsSummary(t: ReportTotals) {
  const v = t.valuation;
  return {
    averagePrice: t.averagePrice,
    marketPrice: t.marketPrice,
    ageYears: v.ageYears,
    vehicleWearPct: v.vehicleWearPct,
    partsWearPct: v.partsWearPct,
    laborMarkupPct: t.laborMarkupPct,
    laborMarkupSum: t.laborMarkupSum,
    repairTotal: t.repairTotal,
    paintTotal: t.paintTotal,
    worksTotal: t.worksTotal,
    sparePartsTotal: t.sparePartsTotal,
    sparePartsWithWear: t.sparePartsWithWear,
    materialsTotal: t.materialsTotal,
    tqyPct: t.tqy?.applicable ? t.tqy.totalPct : null,
    tqyAmount: t.tqyAmount,
    grandTotal: t.grandTotal,
  };
}
