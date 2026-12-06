import {
  badRequest,
  conflict,
  notFound,
} from '../../common/errors/httpError.js';
import { logger } from '../../shared/logger/logger.js';
import { fileStore } from '../../shared/services/fileStore.js';
import { expertService } from '../experts/experts.service.js';
import { vehicleParts } from '../reference/index.js';
import { missingFields } from './reports.completeness.js';
import { reportDocumentService } from './reports.document.service.js';
import { reportEventService } from './reports.events.js';
import { editedAfterIssue } from './reports.hash.js';
import { takenSeqNumbers } from './reports.number.js';
import { reportPhotoService } from './reports.photo.service.js';
import { reportRepository } from './reports.repository.js';
import type { Step4Input } from './reports.schema.js';
import { loadContent, recomputeStatus } from './reports.status.js';

export type { StreamDownloadResult } from './reports.document.service.js';

/** Служебные отпечатки клиенту не нужны: вместо них признак «изменено после скачивания». */
function withIssueState<
  T extends { contentHash: string | null; issuedHash: string | null },
>(row: T) {
  const { contentHash: _c, issuedHash: _i, ...rest } = row;
  return { ...rest, editedAfterIssue: editedAfterIssue(row) };
}

const numberTaken = (reportNumber: string) =>
  conflict(`Номер ${reportNumber} уже есть у другого заключения`, {
    fieldErrors: {
      report_number: ['Этот номер уже занят: возьмите свободный'],
    },
  });

/** Номер заключения общий для офиса: второе заключение с тем же номером не создаётся. */
async function assertNumberFree(reportNumber: string, excludeId?: string) {
  if (await reportRepository.isReportNumberTaken(reportNumber, excludeId)) {
    throw numberTaken(reportNumber);
  }
}

/** Ошибка базы «такой номер уже есть» (уникальный индекс) — тот же 409, что и проверка. */
function isNumberUniqueViolation(error: unknown): boolean {
  const pg = (error as { cause?: unknown })?.cause ?? error;
  const { code, constraint } = (pg ?? {}) as {
    code?: string;
    constraint?: string;
  };
  return code === '23505' && constraint === 'reports_report_number_uniq';
}

/** Сохранение с номером: одновременное занятие номера тоже даёт 409, а не 500. */
async function withNumberGuard<T>(
  reportNumber: string,
  save: () => Promise<T>,
): Promise<T> {
  try {
    return await save();
  } catch (error) {
    if (isNumberUniqueViolation(error)) throw numberTaken(reportNumber);
    throw error;
  }
}

/** Причина удаления выданного заключения: не короче стольких символов. */
export const DELETE_REASON_MIN = 5;

export const reportService = {
  async createReport(
    creatorId: string,
    data: {
      expert_id: string;
      report_number: string;
      report_date: Date;
      application_date: Date;
    },
  ) {
    const expert = await expertService.verifyOwnership(
      creatorId,
      data.expert_id,
    );
    if (!expert) {
      throw badRequest('Expert does not belong to current creator');
    }

    await assertNumberFree(data.report_number);
    const newReport = await withNumberGuard(data.report_number, () =>
      reportRepository.createReport(creatorId, data),
    );
    await reportEventService.recordQuietly({
      reportId: newReport.id,
      reportNumber: data.report_number,
      actorId: creatorId,
      ownerId: creatorId,
      action: 'created',
    });
    return {
      id: newReport.id,
      status: newReport.status,
      current_step: newReport.currentStep,
      message: 'Draft created',
    };
  },

  async getFullReport(creatorId: string, reportId: string) {
    const report = await reportRepository.getOwnedReport(reportId, creatorId);
    const [collections, creatorName] = await Promise.all([
      reportRepository.getStep4Collections(reportId),
      reportRepository.getCreatorName(report.creatorId),
    ]);
    const expert = report.expertId
      ? await reportRepository.getExpertByCreator(report.expertId, creatorId)
      : null;

    return {
      ...withIssueState(report),
      repair_works: collections.repairWorksList,
      paint_works: collections.paintWorksList,
      spare_parts: collections.sparePartsList,
      materials: collections.materialsList,
      expert_name: expert?.fullName ?? null,
      creator_name: creatorName,
    };
  },

  /**
   * Сводка для страницы заключения: что осталось заполнить и суммы по тем же
   * формулам, что и в документе. Отдельно от `getFullReport`, чтобы мастер мог
   * обновлять её после сохранения, не перезагружая данные форм.
   */
  async getSummary(creatorId: string, reportId: string) {
    // Правила «заполнено» строже прежних: старый статус поправляется при открытии.
    return recomputeStatus(reportId, creatorId);
  },

  /**
   * После передачи другому работнику: эксперт тот же по ФИО, но это другая
   * запись, и отпечаток содержимого меняется. Если до передачи правок после
   * скачивания не было, отметка «выдано» переносится на новый отпечаток —
   * передача не делает заключение «Изменено после скачивания».
   */
  async afterOwnerChange(
    reportId: string,
    newOwnerId: string,
    editedBefore: boolean,
  ) {
    const { report, hash } = await loadContent(reportId, newOwnerId);
    if (report.issuedHash !== null && !editedBefore) {
      await reportRepository.setIssuedHash(reportId, hash);
    }
    // Отпечаток сменился из-за записи эксперта, а не правки: в журнале — «передал».
    return recomputeStatus(reportId, newOwnerId, { logEdit: false });
  },

  /** Правка шага 1 у уже созданного заключения (без создания копии). */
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
    const expert = await expertService.verifyOwnership(
      creatorId,
      data.expert_id,
    );
    if (!expert) {
      throw badRequest('Expert does not belong to current creator');
    }
    await assertNumberFree(data.report_number, id);
    await withNumberGuard(data.report_number, () =>
      reportRepository.saveStep1(id, creatorId, data),
    );
    const summary = await recomputeStatus(id, creatorId);
    return { status: summary.status, summary };
  },

  async saveStep2(
    id: string,
    creatorId: string,
    data: Record<string, unknown>,
  ) {
    await reportRepository.saveStep2(id, creatorId, data);
    const summary = await recomputeStatus(id, creatorId);
    return { status: summary.status, summary };
  },

  async saveStep3(
    id: string,
    creatorId: string,
    data: Record<string, unknown>,
  ) {
    await reportRepository.saveStep3(id, creatorId, data);
    const summary = await recomputeStatus(id, creatorId);
    return { status: summary.status, summary };
  },

  async saveStep4(id: string, creatorId: string, data: Step4Input) {
    await reportRepository.saveStep4(id, creatorId, data);
    const summary = await recomputeStatus(id, creatorId);
    return { status: summary.status, summary };
  },

  async saveStep5(id: string, creatorId: string) {
    await reportRepository.saveStep5(id, creatorId);
    const summary = await recomputeStatus(id, creatorId);
    return { status: summary.status, summary };
  },

  async autosave(
    id: string,
    creatorId: string,
    payload: Record<string, unknown>,
  ) {
    const { version } = await reportRepository.autosave(id, creatorId, payload);
    const summary = await recomputeStatus(id, creatorId);
    return { version, status: summary.status, summary };
  },

  /**
   * ФИО эксперта изменилось: пересчитать заключения с ним, чтобы скачанные
   * получили отметку «Изменено после скачивания».
   */
  async refreshReportsOfExpert(creatorId: string, expertId: string) {
    const ids = await reportRepository.listReportIdsByExpert(
      expertId,
      creatorId,
    );
    for (const id of ids) await recomputeStatus(id, creatorId);
  },

  /**
   * Каталог запчастей для подсказок: что эксперты офиса уже вписывали (с
   * последней ценой, сначала по этой модели) и части из справочника.
   */
  async sparePartSuggestions(model: string | undefined) {
    const history = await reportRepository.sparePartHistory(model, 1000);
    const known = new Set(history.map((h) => h.name.toLowerCase()));
    const dictionary = vehicleParts()
      .parts.filter((p) => !known.has(p.uz.toLowerCase()))
      .map((p) => ({ name: p.uz, hint: p.ru }));
    return {
      history: history.map((h) => ({
        name: h.name,
        price: h.price,
        car_model: h.carModel,
        same_model: Boolean(model) && h.carModel === model,
        used_at: h.usedAt,
      })),
      dictionary,
    };
  },

  /** Порядковые номера, занятые на день заключения, и следующий свободный. */
  async reportNumberInfo(date: string, excludeId?: string) {
    const taken = takenSeqNumbers(
      await reportRepository.listReportNumbersOn(date, excludeId),
      date,
    );
    return { taken, next: (taken.at(-1) ?? 0) + 1 };
  },

  /** Журнал заключения: работнику — только своего (иначе 404), администратору — любого. */
  async listEvents(reportId: string, me: { id: string; role: string }) {
    if (me.role !== 'admin') {
      await reportRepository.getOwnedReport(reportId, me.id);
    }
    return reportEventService.listForReport(reportId);
  },

  /** Владелец заключения (для просмотра администратором) или 404. */
  async ownerOf(reportId: string) {
    const report = await reportRepository.getReportById(reportId);
    if (!report) throw notFound('Report not found');
    return report.creatorId;
  },

  /** Все заключения офиса (админка) с именем работника, без служебных отпечатков. */
  async listAllReports(query: {
    page: number;
    limit: number;
    search?: string;
    status?: string;
    creatorId?: string;
    dateFrom?: string;
    dateTo?: string;
    issue?: 'issued' | 'edited';
  }) {
    const { creatorId, ...rest } = query;
    const result = await reportRepository.listReports(creatorId, rest, {
      withCreatorName: true,
    });
    return { ...result, data: result.data.map(withIssueState) };
  },

  async listReports(
    creatorId: string,
    query: { page: number; limit: number; search?: string; status?: string },
  ) {
    const result = await reportRepository.listReports(creatorId, query);
    return { ...result, data: result.data.map(withIssueState) };
  },

  /**
   * Deletes a report together with its photo files. Files are unlinked before
   * the row is removed (the cascade would erase their paths); a file that cannot
   * be removed is logged and does not block the delete.
   * Удаляет только владелец (администратор не удаляет). Заключение, документ
   * которого уже скачивали (выдали клиенту), удаляется только с причиной; она
   * остаётся в журнале действий (решение владельца).
   */
  async deleteReport(id: string, creatorId: string, reason?: string) {
    const report = await reportRepository.getOwnedReport(id, creatorId);
    const why = reason?.trim() ?? '';
    if (report.issuedAt && why.length < DELETE_REASON_MIN) {
      throw conflict(
        'Документ этого заключения уже скачивали (выдан клиенту): удалить можно, только указав причину',
        { reason: 'report_issued' },
      );
    }
    // Сначала запись в журнал: без неё выданное заключение не удаляется.
    await reportEventService.record({
      reportId: id,
      reportNumber: report.reportNumber,
      actorId: creatorId,
      ownerId: creatorId,
      action: 'deleted',
      details: {
        issued: report.issuedAt !== null,
        ...(why ? { reason: why } : {}),
        owner_name: report.ownerName,
        license_plate: report.licensePlate,
      },
    });
    const photosRows = await reportRepository.listPhotosByReportId(id);

    for (const photo of photosRows) {
      if (!photo.filePath) continue;
      try {
        await fileStore.deletePhoto(photo.filePath);
      } catch (err) {
        logger.error('photo_delete_failed', {
          reportId: id,
          photoId: photo.id,
          file_path: photo.filePath,
          reason:
            (err as NodeJS.ErrnoException).code ??
            (err instanceof Error ? err.message : 'unknown'),
        });
      }
    }

    return reportRepository.deleteReport(id, creatorId);
  },

  /** Labels of required fields that are still empty (see reports.completeness.ts). */
  validateCompleteness(
    report: Record<string, unknown>,
    collections?: { repairWorksList: unknown[] },
  ): string[] {
    return missingFields(report, collections);
  },
  ...reportDocumentService,
  ...reportPhotoService,
};
