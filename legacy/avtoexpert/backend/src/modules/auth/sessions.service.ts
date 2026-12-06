/**
 * Сеансы входа (таблица `sessions`): одно устройство — один сеанс.
 *
 * - Вход создаёт сеанс; «Выйти» закрывает его, и копия refresh-токена больше
 *   не продлевает вход.
 * - Каждое продление меняет поколение токена. Старый токен — признак копии:
 *   сеанс закрывается (окно {@link REFRESH_GRACE_MS} — для параллельного
 *   продления из двух вкладок одного браузера).
 * - Закрыть другие сеансы можно только из сеанса старше {@link TRUST_HOURS}:
 *   посторонний, только что вошедший с украденным паролем, не выкинет владельца.
 * - Каждый запрос проверяет, что сеанс не закрыт и сотрудник не отключён, и
 *   берёт роль из базы (кеш {@link ACTIVE_CACHE_MS}, сбрасывается при смене
 *   роли и отключении), поэтому изменения действуют сразу, а не через 15 минут.
 */
import { and, desc, eq, gt, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import {
  badRequest,
  HttpError,
  notFound,
  unauthorized,
} from '../../common/errors/httpError.js';
import { db } from '../../db/index.js';
import { creators, sessions } from '../../db/schema.js';
import { logger } from '../../shared/logger/logger.js';
import { describeDevice } from './deviceName.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Сеанс живёт не дольше 30 дней от входа, потом — вход заново. */
export const SESSION_MAX_AGE_DAYS = 30;
/** Сколько часов сеанс должен прожить, чтобы закрывать другие. */
export const TRUST_HOURS = 48;
/** Активных сеансов на пользователя; лишние (самые давние) закрываются. */
export const MAX_ACTIVE_SESSIONS = 20;
/** Предыдущий токен ещё принимается столько после продления (две вкладки). */
export const REFRESH_GRACE_MS = 60 * 1000;
/** Сколько помнить ответ «сеанс активен» для проверки каждого запроса. */
const ACTIVE_CACHE_MS = 30 * 1000;
const ACTIVE_CACHE_LIMIT = 5_000;
/** Закрытые и истёкшие сеансы удаляются через 30 дней. */
const KEEP_ENDED_MS = 30 * DAY_MS;

export type RevokeReason =
  | 'logout'
  | 'user'
  | 'others'
  | 'admin'
  | 'reuse'
  | 'limit'
  | 'password'
  | 'disabled';

/** Учётная запись за сеансом: роль и флаг временного пароля — из базы, не из токена. */
export interface SessionAccount {
  fullName: string;
  role: 'creator' | 'admin';
  mustChangePassword: boolean;
}

type SessionRow = typeof sessions.$inferSelect;

const isLive = (s: Pick<SessionRow, 'revokedAt' | 'expiresAt'>, now: Date) =>
  s.revokedAt === null && s.expiresAt.getTime() > now.getTime();

/**
 * Ответ проверки сеанса на время {@link ACTIVE_CACHE_MS}; закрытые — сразу
 * `null`. Смена роли, отключение и смена пароля сбрасывают записи сотрудника
 * ({@link sessionService.forgetCreator}).
 */
const activeCache = new Map<
  string,
  { account: SessionAccount | null; creatorId: string | null; until: number }
>();

function remember(
  id: string,
  account: SessionAccount | null,
  creatorId: string | null,
  ttl: number,
) {
  if (activeCache.size >= ACTIVE_CACHE_LIMIT) activeCache.clear();
  activeCache.set(id, { account, creatorId, until: Date.now() + ttl });
}

/** Когда сеанс сможет закрывать другие. */
export const trustedFrom = (createdAt: Date) =>
  new Date(createdAt.getTime() + TRUST_HOURS * HOUR_MS);

const notTrusted = (availableAt: Date) =>
  new HttpError(
    403,
    `Завершать другие сеансы можно через ${TRUST_HOURS} ч после входа на этом устройстве`,
    { available_at: availableAt.toISOString() },
  );

export const sessionService = {
  async create(
    creatorId: string,
    userAgent?: string | null,
    ip?: string | null,
  ) {
    const now = new Date();
    const [row] = await db
      .insert(sessions)
      .values({
        creatorId,
        userAgent: userAgent?.slice(0, 512) ?? null,
        ip: ip?.slice(0, 64) ?? null,
        createdAt: now,
        rotatedAt: now,
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + SESSION_MAX_AGE_DAYS * DAY_MS),
      })
      .returning();
    if (!row) throw new Error('session_not_created');
    await sessionService.enforceLimit(creatorId);
    await sessionService.cleanup();
    return row;
  },

  /** Больше {@link MAX_ACTIVE_SESSIONS} активных — закрыть самые давние. */
  async enforceLimit(creatorId: string) {
    const live = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.creatorId, creatorId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(sessions.lastUsedAt));
    const extra = live.slice(MAX_ACTIVE_SESSIONS).map((r) => r.id);
    if (extra.length > 0) await sessionService.revokeIds(extra, 'limit');
  },

  async cleanup() {
    const before = new Date(Date.now() - KEEP_ENDED_MS);
    await db
      .delete(sessions)
      .where(
        or(lt(sessions.revokedAt, before), lt(sessions.expiresAt, before)),
      );
  },

  async revokeIds(ids: string[], reason: RevokeReason) {
    if (ids.length === 0) return [];
    const rows = await db
      .update(sessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(inArray(sessions.id, ids), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    for (const id of ids) {
      remember(id, null, null, SESSION_MAX_AGE_DAYS * DAY_MS);
    }
    return rows;
  },

  /**
   * Продление: проверяет сеанс и поколение токена, возвращает новое поколение.
   * Повтор старого токена закрывает сеанс.
   */
  async rotate(
    sessionId: string,
    generation: number,
    creatorId: string,
    client: { userAgent?: string | null; ip?: string | null },
  ): Promise<number> {
    const now = new Date();
    const [s] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .limit(1);
    if (!s || s.creatorId !== creatorId || !isLive(s, now)) {
      throw unauthorized('Session ended');
    }

    if (generation === s.generation) {
      const [updated] = await db
        .update(sessions)
        .set({
          generation: s.generation + 1,
          rotatedAt: now,
          lastUsedAt: now,
          userAgent: client.userAgent?.slice(0, 512) ?? s.userAgent,
          ip: client.ip?.slice(0, 64) ?? s.ip,
        })
        .where(
          and(
            eq(sessions.id, sessionId),
            eq(sessions.generation, generation),
            isNull(sessions.revokedAt),
          ),
        )
        .returning({ generation: sessions.generation });
      if (updated) return updated.generation;
      // Другая вкладка продлила в ту же секунду — её поколение и берём.
      const [again] = await db
        .select()
        .from(sessions)
        .where(eq(sessions.id, sessionId))
        .limit(1);
      if (
        again &&
        isLive(again, new Date()) &&
        again.generation === generation + 1
      ) {
        return again.generation;
      }
      throw unauthorized('Session ended');
    }

    if (
      generation === s.generation - 1 &&
      now.getTime() - s.rotatedAt.getTime() < REFRESH_GRACE_MS
    ) {
      return s.generation;
    }

    // Старый токен: у кого-то его копия. Сеанс закрывается для всех.
    await sessionService.revokeIds([sessionId], 'reuse');
    logger.warn('session_token_reuse', {
      category: 'security',
      eventType: 'session_token_reuse',
      sessionId,
      actorUserId: creatorId,
      clientIp: client.ip ?? null,
    });
    throw unauthorized('Session ended');
  },

  /**
   * Учётная запись за сеансом, если сеанс не закрыт и не истёк, а сотрудник
   * не отключён; иначе `null` (для каждого запроса, с кешем).
   */
  async account(
    sessionId: string,
    creatorId: string,
  ): Promise<SessionAccount | null> {
    const cached = activeCache.get(sessionId);
    if (cached && cached.until > Date.now()) {
      return cached.creatorId === creatorId || cached.account === null
        ? cached.account
        : null;
    }
    const [s] = await db
      .select({
        creatorId: sessions.creatorId,
        revokedAt: sessions.revokedAt,
        expiresAt: sessions.expiresAt,
        fullName: creators.fullName,
        role: creators.role,
        mustChangePassword: creators.mustChangePassword,
        disabledAt: creators.disabledAt,
      })
      .from(sessions)
      .innerJoin(creators, eq(creators.id, sessions.creatorId))
      .where(eq(sessions.id, sessionId))
      .limit(1);
    const ok =
      s !== undefined &&
      s.creatorId === creatorId &&
      s.disabledAt === null &&
      isLive(s, new Date());
    const account: SessionAccount | null = ok
      ? {
          fullName: s.fullName,
          role: s.role === 'admin' ? 'admin' : 'creator',
          mustChangePassword: s.mustChangePassword,
        }
      : null;
    remember(sessionId, account, s?.creatorId ?? null, ACTIVE_CACHE_MS);
    return account;
  },

  /** Данные сотрудника изменились: следующий запрос прочитает их из базы. */
  forgetCreator(creatorId: string) {
    for (const [id, entry] of activeCache) {
      if (entry.creatorId === creatorId) activeCache.delete(id);
    }
  },

  /** Активные сеансы пользователя для страницы «Устройства». */
  async list(creatorId: string, currentId: string) {
    const rows = await db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.creatorId, creatorId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(sessions.lastUsedAt));
    const current = rows.find((r) => r.id === currentId);
    const availableAt = current ? trustedFrom(current.createdAt) : null;
    return {
      sessions: rows.map((r) => ({
        id: r.id,
        ...describeDevice(r.userAgent),
        ip: r.ip,
        created_at: r.createdAt.toISOString(),
        last_used_at: r.lastUsedAt.toISOString(),
        current: r.id === currentId,
      })),
      trust_hours: TRUST_HOURS,
      can_manage_others:
        availableAt !== null && availableAt.getTime() <= Date.now(),
      manage_available_at: availableAt?.toISOString() ?? null,
    };
  },

  /** Текущий сеанс достаточно давний, чтобы закрывать другие. */
  async assertCanManageOthers(creatorId: string, currentId: string) {
    const [cur] = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, currentId), eq(sessions.creatorId, creatorId)))
      .limit(1);
    if (!cur || !isLive(cur, new Date())) throw unauthorized('Session ended');
    const availableAt = trustedFrom(cur.createdAt);
    if (availableAt.getTime() > Date.now()) throw notTrusted(availableAt);
  },

  async revokeOne(creatorId: string, currentId: string, targetId: string) {
    if (targetId === currentId) {
      throw badRequest('Это текущее устройство: чтобы выйти, нажмите «Выйти»');
    }
    await sessionService.assertCanManageOthers(creatorId, currentId);
    const [target] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, targetId),
          eq(sessions.creatorId, creatorId),
          isNull(sessions.revokedAt),
        ),
      )
      .limit(1);
    if (!target) throw notFound('Сеанс не найден или уже завершён');
    await sessionService.revokeIds([targetId], 'user');
  },

  async revokeOthers(creatorId: string, currentId: string) {
    await sessionService.assertCanManageOthers(creatorId, currentId);
    return sessionService.revokeOthersOf(creatorId, currentId, 'others');
  },

  /** Все сеансы, кроме текущего, без правила 48 ч (после смены пароля). */
  async revokeOthersOf(
    creatorId: string,
    currentId: string,
    reason: RevokeReason,
  ) {
    const others = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.creatorId, creatorId),
          ne(sessions.id, currentId),
          isNull(sessions.revokedAt),
        ),
      );
    const rows = await sessionService.revokeIds(
      others.map((o) => o.id),
      reason,
    );
    return rows.length;
  },

  /** Все сеансы пользователя (администратор). */
  async revokeAllOf(creatorId: string, reason: RevokeReason) {
    const live = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(eq(sessions.creatorId, creatorId), isNull(sessions.revokedAt)),
      );
    const rows = await sessionService.revokeIds(
      live.map((s) => s.id),
      reason,
    );
    return rows.length;
  },

  /** «Выйти»: закрыть свой сеанс (id и владелец — из подписанного токена). */
  async revokeOwn(sessionId: string, creatorId: string) {
    const [s] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.creatorId, creatorId)))
      .limit(1);
    if (s) await sessionService.revokeIds([s.id], 'logout');
  },
};
