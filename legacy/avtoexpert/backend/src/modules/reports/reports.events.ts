/**
 * Журнал действий по заключению: создал, изменил, скачал, передал, удалил —
 * кто и когда. Записи хранятся и после удаления заключения (`report_events`
 * без внешнего ключа на `reports`).
 *
 * Сохранения черновика идут каждые несколько секунд, поэтому подряд идущие
 * правки одного сотрудника сливаются в одну запись «изменил» (окно
 * {@link EDIT_MERGE_MS}): в ней число сохранений и время первого и последнего.
 */
import { aliasedTable, and, count, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { creators, reportEvents } from '../../db/schema.js';
import { logger } from '../../shared/logger/logger.js';

export const REPORT_ACTIONS = [
  'created',
  'edited',
  'downloaded',
  'transferred',
  'deleted',
] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];

/** Правки одного сотрудника с паузой меньше этой — одна запись «изменил». */
export const EDIT_MERGE_MS = 30 * 60 * 1000;

interface EventInput {
  reportId: string;
  reportNumber: string | null;
  actorId: string;
  ownerId: string;
  action: ReportAction;
  details?: Record<string, unknown>;
}

const actor = aliasedTable(creators, 'actor');
const owner = aliasedTable(creators, 'owner');

const eventColumns = {
  id: reportEvents.id,
  reportId: reportEvents.reportId,
  reportNumber: reportEvents.reportNumber,
  action: reportEvents.action,
  details: reportEvents.details,
  createdAt: reportEvents.createdAt,
  updatedAt: reportEvents.updatedAt,
  actorId: reportEvents.actorId,
  actorName: actor.fullName,
  actorRole: actor.role,
  ownerId: reportEvents.ownerId,
  ownerName: owner.fullName,
};

export const reportEventService = {
  /** Записать действие. Ошибка записи пробрасывается (удаление без записи не идёт). */
  async record(input: EventInput) {
    await db.insert(reportEvents).values({
      reportId: input.reportId,
      reportNumber: input.reportNumber,
      actorId: input.actorId,
      ownerId: input.ownerId,
      action: input.action,
      details: input.details ?? null,
    });
  },

  /** Как {@link record}, но сбой журнала не мешает самой работе (сохранение, скачивание). */
  async recordQuietly(input: EventInput) {
    try {
      await reportEventService.record(input);
    } catch (err) {
      logger.error('report_event_failed', {
        reportId: input.reportId,
        action: input.action,
        reason: err instanceof Error ? err.message : 'unknown',
      });
    }
  },

  /** «Изменил»: продолжить последнюю запись этого сотрудника или начать новую. */
  async recordEdit(input: Omit<EventInput, 'action' | 'details'>) {
    try {
      const [last] = await db
        .select()
        .from(reportEvents)
        .where(eq(reportEvents.reportId, input.reportId))
        .orderBy(desc(reportEvents.id))
        .limit(1);
      const now = new Date();
      if (
        last &&
        last.action === 'edited' &&
        last.actorId === input.actorId &&
        now.getTime() - last.updatedAt.getTime() < EDIT_MERGE_MS
      ) {
        const prev = (last.details ?? {}) as { count?: number };
        await db
          .update(reportEvents)
          .set({
            updatedAt: now,
            reportNumber: input.reportNumber,
            details: { count: (prev.count ?? 1) + 1 },
          })
          .where(eq(reportEvents.id, last.id));
        return;
      }
      await reportEventService.record({
        ...input,
        action: 'edited',
        details: { count: 1 },
      });
    } catch (err) {
      logger.error('report_event_failed', {
        reportId: input.reportId,
        action: 'edited',
        reason: err instanceof Error ? err.message : 'unknown',
      });
    }
  },

  /**
   * «Скачал»: повторные скачивания тем же сотрудником (то же значение «выдано»)
   * в пределах {@link EDIT_MERGE_MS} — одна запись с числом скачиваний.
   */
  async recordDownload(
    input: Omit<EventInput, 'action' | 'details'> & { issued: boolean },
  ) {
    try {
      const [last] = await db
        .select()
        .from(reportEvents)
        .where(eq(reportEvents.reportId, input.reportId))
        .orderBy(desc(reportEvents.id))
        .limit(1);
      const now = new Date();
      const prev = (last?.details ?? {}) as {
        count?: number;
        issued?: boolean;
      };
      if (
        last &&
        last.action === 'downloaded' &&
        last.actorId === input.actorId &&
        prev.issued === input.issued &&
        now.getTime() - last.updatedAt.getTime() < EDIT_MERGE_MS
      ) {
        await db
          .update(reportEvents)
          .set({
            updatedAt: now,
            details: { issued: input.issued, count: (prev.count ?? 1) + 1 },
          })
          .where(eq(reportEvents.id, last.id));
        return;
      }
      await reportEventService.record({
        reportId: input.reportId,
        reportNumber: input.reportNumber,
        actorId: input.actorId,
        ownerId: input.ownerId,
        action: 'downloaded',
        details: { issued: input.issued, count: 1 },
      });
    } catch (err) {
      logger.error('report_event_failed', {
        reportId: input.reportId,
        action: 'downloaded',
        reason: err instanceof Error ? err.message : 'unknown',
      });
    }
  },

  /** Журнал одного заключения, новые сверху. */
  async listForReport(reportId: string) {
    return db
      .select(eventColumns)
      .from(reportEvents)
      .leftJoin(actor, eq(actor.id, reportEvents.actorId))
      .leftJoin(owner, eq(owner.id, reportEvents.ownerId))
      .where(eq(reportEvents.reportId, reportId))
      .orderBy(desc(reportEvents.id))
      .limit(500);
  },

  /** Журнал офиса для администратора: фильтр по работнику и действию. */
  async listAll(query: {
    page: number;
    limit: number;
    creatorId?: string;
    action?: ReportAction;
  }) {
    const conditions = [];
    if (query.creatorId)
      conditions.push(eq(reportEvents.ownerId, query.creatorId));
    if (query.action) conditions.push(eq(reportEvents.action, query.action));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total } = { total: 0 }] = await db
      .select({ total: count() })
      .from(reportEvents)
      .where(where);
    const data = await db
      .select(eventColumns)
      .from(reportEvents)
      .leftJoin(actor, eq(actor.id, reportEvents.actorId))
      .leftJoin(owner, eq(owner.id, reportEvents.ownerId))
      .where(where)
      .orderBy(desc(reportEvents.updatedAt), desc(reportEvents.id))
      .limit(query.limit)
      .offset((query.page - 1) * query.limit);
    return {
      data,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },
};
