import { and, count, eq, isNull, max, ne, sql } from 'drizzle-orm';
import {
  badRequest,
  conflict,
  notFound,
} from '../../common/errors/httpError.js';
import { db } from '../../db/index.js';
import { creators, experts, reports, sessions } from '../../db/schema.js';
import { logger } from '../../shared/logger/logger.js';
import {
  fileStore,
  TEMPLATE_FILE_NAME,
} from '../../shared/services/fileStore.js';
import {
  generateTemporaryPassword,
  hashPassword,
  sessionService,
} from '../auth/index.js';
import {
  invalidateTemplateCache,
  reportEventService,
  reportService,
  templateProblem,
} from '../reports/index.js';
import type { AdminEventsQuery, AdminReportsQuery } from './admin.schemas.js';

/**
 * Roles supported by the `creators.role` column (see `db/schema.ts`). Mirrored
 * here so admin mutations can validate the requested target value without
 * touching the DB layer.
 */
const ALLOWED_ROLES = ['creator', 'admin'] as const;
export type CreatorRole = (typeof ALLOWED_ROLES)[number];

/** Номер блокировки: проверка «останется ли администратор» и смена — без гонок. */
const ADMIN_GUARD_LOCK = 7_300_101;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Сотрудник по id или 404. */
async function findCreator(creatorId: string, tx: Tx | typeof db = db) {
  const [row] = await tx
    .select()
    .from(creators)
    .where(eq(creators.id, creatorId))
    .limit(1);
  if (!row) throw notFound('Сотрудник не найден');
  return row;
}

/** Своя учётная запись меняется не здесь: так администратор не запрёт сам себя. */
function assertNotSelf(
  actorUserId: string,
  creatorId: string,
  message: string,
) {
  if (actorUserId === creatorId) throw badRequest(message);
}

/** Действующих администраторов, кроме `exceptId`. */
async function otherActiveAdmins(tx: Tx, exceptId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(${ADMIN_GUARD_LOCK})`);
  const [row] = await tx
    .select({ n: count() })
    .from(creators)
    .where(
      and(
        eq(creators.role, 'admin'),
        isNull(creators.disabledAt),
        ne(creators.id, exceptId),
      ),
    );
  return row?.n ?? 0;
}

const LAST_ADMIN = 'Это единственный администратор: сначала назначьте другого';

export const adminService = {
  async listAllReports(query: AdminReportsQuery) {
    return reportService.listAllReports({
      page: query.page,
      limit: query.limit,
      search: query.search,
      status: query.status,
      creatorId: query.creator_id,
      dateFrom: query.date_from,
      dateTo: query.date_to,
      issue: query.issue,
    });
  },

  /** Журнал действий офиса (в том числе по удалённым заключениям). */
  async listEvents(query: AdminEventsQuery) {
    return reportEventService.listAll({
      page: query.page,
      limit: query.limit,
      creatorId: query.creator_id,
      action: query.action,
    });
  },

  /**
   * Карточка работника: учётная запись, сводка по заключениям, его эксперты
   * (сколько заключений у каждого) и устройства, где выполнен вход.
   */
  async getCreatorCard(creatorId: string) {
    const creator = await findCreator(creatorId);
    const [stats] = await db
      .select({
        total: count(),
        complete:
          sql<number>`count(*) filter (where ${reports.status} = 'complete')`.mapWith(
            Number,
          ),
        issued:
          sql<number>`count(*) filter (where ${reports.issuedAt} is not null)`.mapWith(
            Number,
          ),
        edited:
          sql<number>`count(*) filter (where ${reports.issuedHash} is not null and ${reports.contentHash} is not null and ${reports.issuedHash} <> ${reports.contentHash})`.mapWith(
            Number,
          ),
        lastReportAt: max(reports.updatedAt),
      })
      .from(reports)
      .where(eq(reports.creatorId, creatorId));
    const expertRows = await db
      .select({
        id: experts.id,
        fullName: experts.fullName,
        reportCount: count(reports.id),
      })
      .from(experts)
      .leftJoin(reports, eq(reports.expertId, experts.id))
      .where(eq(experts.creatorId, creatorId))
      .groupBy(experts.id, experts.fullName)
      .orderBy(experts.fullName);
    const devices = await sessionService.list(creatorId, '');

    return {
      id: creator.id,
      login: creator.login,
      fullName: creator.fullName,
      role: creator.role,
      createdAt: creator.createdAt,
      disabledAt: creator.disabledAt,
      mustChangePassword: creator.mustChangePassword,
      passwordChangedAt: creator.passwordChangedAt,
      reports: {
        total: Number(stats?.total ?? 0),
        complete: stats?.complete ?? 0,
        incomplete: Number(stats?.total ?? 0) - (stats?.complete ?? 0),
        issued: stats?.issued ?? 0,
        edited: stats?.edited ?? 0,
        lastUpdatedAt: stats?.lastReportAt ?? null,
      },
      experts: expertRows,
      sessions: devices.sessions.map(({ current: _c, ...s }) => s),
    };
  },

  async getReportDetails(reportId: string) {
    const [report] = await db
      .select()
      .from(reports)
      .where(eq(reports.id, reportId))
      .limit(1);

    if (!report) {
      throw notFound('Report not found');
    }

    const [creator] = await db
      .select({ id: creators.id, fullName: creators.fullName })
      .from(creators)
      .where(eq(creators.id, report.creatorId))
      .limit(1);

    return { ...report, creator };
  },

  /** Сотрудники со сводкой: заключений, последняя активность, открытых сеансов. */
  async listCreators() {
    const reportCounts = db
      .select({ creatorId: reports.creatorId, n: count().as('report_count') })
      .from(reports)
      .groupBy(reports.creatorId)
      .as('rc');
    const activity = db
      .select({
        creatorId: sessions.creatorId,
        lastUsedAt: max(sessions.lastUsedAt).as('last_used_at'),
        live: sql<number>`count(*) filter (where ${sessions.revokedAt} is null and ${sessions.expiresAt} > now())`
          .mapWith(Number)
          .as('live_sessions'),
      })
      .from(sessions)
      .groupBy(sessions.creatorId)
      .as('act');
    const rows = await db
      .select({
        id: creators.id,
        login: creators.login,
        fullName: creators.fullName,
        role: creators.role,
        createdAt: creators.createdAt,
        disabledAt: creators.disabledAt,
        mustChangePassword: creators.mustChangePassword,
        reportCount: reportCounts.n,
        lastActiveAt: activity.lastUsedAt,
        liveSessions: activity.live,
      })
      .from(creators)
      .leftJoin(reportCounts, eq(reportCounts.creatorId, creators.id))
      .leftJoin(activity, eq(activity.creatorId, creators.id))
      .orderBy(creators.fullName);
    return rows.map((r) => ({
      ...r,
      reportCount: Number(r.reportCount ?? 0),
      liveSessions: Number(r.liveSessions ?? 0),
    }));
  },

  /**
   * Новый сотрудник с временным паролем. Пароль возвращается один раз:
   * в базе только хеш, администратор передаёт его сотруднику сам.
   * Нового администратора заводит только давний сеанс (правило 48 ч):
   * вошедший с чужим паролем не оставит себе запасной вход.
   */
  async createCreator(
    actorUserId: string,
    actorSessionId: string,
    input: { login: string; full_name: string; role: CreatorRole },
  ) {
    if (input.role === 'admin') {
      await sessionService.assertCanManageOthers(actorUserId, actorSessionId);
    }
    const password = generateTemporaryPassword();
    const passwordHash = await hashPassword(password);
    const [created] = await db
      .insert(creators)
      .values({
        login: input.login,
        fullName: input.full_name,
        role: input.role,
        passwordHash,
        mustChangePassword: true,
      })
      .onConflictDoNothing({ target: creators.login })
      .returning({ id: creators.id });
    if (!created) throw conflict('Такой логин уже занят');

    logger.info('creator_created', {
      category: 'security',
      eventType: 'creator_created',
      actorUserId,
      targetResourceId: created.id,
      afterValue: { login: input.login, role: input.role },
    });
    return { id: created.id, temporary_password: password };
  },

  /**
   * Новый временный пароль сотруднику (забыл пароль). Все его сеансы
   * закрываются; при входе он обязан сменить пароль.
   */
  async resetCreatorPassword(
    actorUserId: string,
    actorSessionId: string,
    creatorId: string,
  ) {
    assertNotSelf(
      actorUserId,
      creatorId,
      'Свой пароль меняйте на странице «Сменить пароль»',
    );
    await sessionService.assertCanManageOthers(actorUserId, actorSessionId);
    await findCreator(creatorId);
    const password = generateTemporaryPassword();
    await db
      .update(creators)
      .set({
        passwordHash: await hashPassword(password),
        mustChangePassword: true,
        passwordChangedAt: new Date(),
      })
      .where(eq(creators.id, creatorId));
    const revoked = await sessionService.revokeAllOf(creatorId, 'admin');
    sessionService.forgetCreator(creatorId);

    logger.info('password_reset', {
      category: 'security',
      eventType: 'password_reset',
      actorUserId,
      targetResourceId: creatorId,
      sessionsRevoked: revoked,
    });
    return { temporary_password: password };
  },

  /** Отключить (уволился): вход закрыт сразу, заключения остаются. */
  async disableCreator(
    actorUserId: string,
    actorSessionId: string,
    creatorId: string,
  ) {
    assertNotSelf(actorUserId, creatorId, 'Себя отключить нельзя');
    await sessionService.assertCanManageOthers(actorUserId, actorSessionId);
    await db.transaction(async (tx) => {
      const target = await findCreator(creatorId, tx);
      if (target.disabledAt) return;
      if (
        target.role === 'admin' &&
        (await otherActiveAdmins(tx, creatorId)) < 1
      ) {
        throw conflict(LAST_ADMIN);
      }
      await tx
        .update(creators)
        .set({ disabledAt: new Date() })
        .where(eq(creators.id, creatorId));
    });
    const revoked = await sessionService.revokeAllOf(creatorId, 'disabled');
    sessionService.forgetCreator(creatorId);

    logger.info('creator_disabled', {
      category: 'security',
      eventType: 'creator_disabled',
      actorUserId,
      targetResourceId: creatorId,
      sessionsRevoked: revoked,
    });
    return { disabled: true };
  },

  /** Вернуть доступ отключённому сотруднику (пароль прежний). */
  async enableCreator(actorUserId: string, creatorId: string) {
    const target = await findCreator(creatorId);
    if (target.disabledAt) {
      await db
        .update(creators)
        .set({ disabledAt: null })
        .where(eq(creators.id, creatorId));
      sessionService.forgetCreator(creatorId);
      logger.info('creator_enabled', {
        category: 'security',
        eventType: 'creator_enabled',
        actorUserId,
        targetResourceId: creatorId,
      });
    }
    return { disabled: false };
  },

  async getTemplateInfo() {
    const info = await fileStore.templateInfo();
    if (!info) {
      throw notFound('Template not found');
    }
    return { exists: true, name: TEMPLATE_FILE_NAME, ...info };
  },

  /**
   * Publish a new docx template. Emits a structured
   * `template_publish` security log line capturing the file's size and
   * modification time before and after the write so the change is auditable
   * even though the on-disk template is not versioned in the database.
   */
  async uploadTemplate(
    actorUserId: string,
    actorSessionId: string,
    base64Data: string,
  ) {
    // Шаблон меняет все документы офиса: только давний сеанс (правило 48 ч).
    await sessionService.assertCanManageOthers(actorUserId, actorSessionId);
    const templateBuffer = Buffer.from(base64Data, 'base64');
    const problem = templateProblem(templateBuffer);
    if (problem) throw badRequest(problem);

    const before = await fileStore.templateInfo();
    const beforeValue = before
      ? { size: before.size, last_modified: before.lastModified.toISOString() }
      : null;

    await fileStore.saveTemplate(templateBuffer);
    invalidateTemplateCache();

    const after = await fileStore.templateInfo();
    const afterValue = after
      ? { size: after.size, last_modified: after.lastModified.toISOString() }
      : null;

    logger.info('template_publish', {
      category: 'security',
      eventType: 'template_publish',
      actorUserId,
      targetResourceId: TEMPLATE_FILE_NAME,
      beforeValue,
      afterValue,
    });

    return { message: 'Template updated successfully' };
  },

  /**
   * Change a creator's role. Emits a structured `role_change` security log
   * line with the previous and new role values. No log line is emitted when
   * the requested role matches the current value (no-op).
   */
  async updateCreatorRole(
    actorUserId: string,
    actorSessionId: string,
    creatorId: string,
    newRole: CreatorRole,
  ) {
    if (!ALLOWED_ROLES.includes(newRole)) {
      throw badRequest('Invalid role');
    }
    assertNotSelf(actorUserId, creatorId, 'Свою роль менять нельзя');
    await sessionService.assertCanManageOthers(actorUserId, actorSessionId);

    const result = await db.transaction(async (tx) => {
      const existing = await findCreator(creatorId, tx);
      if (existing.role === newRole) {
        return { existing, updated: null };
      }
      if (
        existing.role === 'admin' &&
        !existing.disabledAt &&
        (await otherActiveAdmins(tx, creatorId)) < 1
      ) {
        throw conflict(LAST_ADMIN);
      }
      const [updated] = await tx
        .update(creators)
        .set({ role: newRole })
        .where(eq(creators.id, creatorId))
        .returning({ id: creators.id, role: creators.role });
      return { existing, updated };
    });
    const { existing, updated } = result;
    if (!updated) {
      return { id: existing.id, role: existing.role };
    }
    // Права меняются сразу, без повторного входа.
    sessionService.forgetCreator(creatorId);

    logger.info('role_change', {
      category: 'security',
      eventType: 'role_change',
      actorUserId,
      targetResourceId: creatorId,
      beforeValue: { role: existing.role },
      afterValue: { role: updated.role },
    });

    return updated;
  },

  /**
   * Передать заключение другому работнику. Эксперт принадлежит работнику,
   * поэтому у нового владельца берётся эксперт с тем же ФИО, а если такого
   * нет — создаётся копия: ФИО в документе не меняется, и заключение не
   * становится «Изменено после скачивания». Администратору (и отключённому
   * сотруднику) не передаётся: он заключения не правит.
   */
  async changeReportOwner(
    actorUserId: string,
    reportId: string,
    newOwnerId: string,
  ) {
    const ownerBefore = await reportService.ownerOf(reportId);
    const { editedAfterIssue: editedBefore } = await reportService.getSummary(
      ownerBefore,
      reportId,
    );
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: reports.id,
          creatorId: reports.creatorId,
          expertId: reports.expertId,
          reportNumber: reports.reportNumber,
        })
        .from(reports)
        .where(eq(reports.id, reportId))
        .limit(1)
        .for('update');
      if (!existing) throw notFound('Заключение не найдено');

      const newOwner = await findCreator(newOwnerId, tx);
      if (newOwner.disabledAt) {
        throw conflict('Сотрудник отключён: сначала включите его');
      }
      if (newOwner.role !== 'creator') {
        throw conflict(
          'Передать можно только работнику: администратор заключения не изменяет',
        );
      }
      if (existing.creatorId === newOwnerId) {
        return { existing, expertId: existing.expertId, expertCreated: false };
      }

      const [oldExpert] = await tx
        .select({ fullName: experts.fullName })
        .from(experts)
        .where(eq(experts.id, existing.expertId))
        .limit(1);
      const expertName = oldExpert?.fullName.trim() ?? '';
      const [sameName] = await tx
        .select({ id: experts.id })
        .from(experts)
        .where(
          and(
            eq(experts.creatorId, newOwnerId),
            sql`lower(trim(${experts.fullName})) = lower(${expertName})`,
          ),
        )
        .limit(1);
      let expertId = sameName?.id;
      if (!expertId) {
        const [copy] = await tx
          .insert(experts)
          .values({ creatorId: newOwnerId, fullName: expertName })
          .returning({ id: experts.id });
        expertId = copy?.id;
      }
      if (!expertId) throw new Error('expert_not_created');

      await tx
        .update(reports)
        .set({ creatorId: newOwnerId, expertId })
        .where(eq(reports.id, reportId));
      return { existing, expertId, expertCreated: !sameName };
    });

    const { existing, expertId, expertCreated } = result;
    if (existing.creatorId !== newOwnerId) {
      await reportService.afterOwnerChange(reportId, newOwnerId, editedBefore);
      const [from, to] = await Promise.all([
        findCreator(existing.creatorId),
        findCreator(newOwnerId),
      ]);
      await reportEventService.recordQuietly({
        reportId,
        reportNumber: existing.reportNumber,
        actorId: actorUserId,
        ownerId: newOwnerId,
        action: 'transferred',
        details: {
          from_id: from.id,
          from_name: from.fullName,
          to_id: to.id,
          to_name: to.fullName,
          expert_created: expertCreated,
        },
      });
      logger.info('report_owner_change', {
        category: 'security',
        eventType: 'report_owner_change',
        actorUserId,
        targetResourceId: reportId,
        beforeValue: {
          creator_id: existing.creatorId,
          expert_id: existing.expertId,
        },
        afterValue: { creator_id: newOwnerId, expert_id: expertId },
      });
    }
    return {
      id: reportId,
      creatorId: newOwnerId,
      expertId,
      expertCreated,
    };
  },

  /** Закрыть все сеансы сотрудника; следующий запрос с его устройств — вход заново. */
  async revokeCreatorSessions(
    actorUserId: string,
    actorSessionId: string,
    creatorId: string,
  ) {
    // То же правило, что у пользователя: администратор, только что вошедший
    // (например, с украденным паролем), не может выкинуть остальных.
    await sessionService.assertCanManageOthers(actorUserId, actorSessionId);
    const [target] = await db
      .select({ id: creators.id })
      .from(creators)
      .where(eq(creators.id, creatorId))
      .limit(1);
    if (!target) {
      throw notFound('Creator not found');
    }
    const revoked = await sessionService.revokeAllOf(creatorId, 'admin');
    logger.info('sessions_revoked_by_admin', {
      category: 'security',
      eventType: 'sessions_revoked_by_admin',
      actorUserId,
      targetResourceId: creatorId,
      count: revoked,
    });
    return { revoked };
  },
};
