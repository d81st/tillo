import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asSystem, pool, query } from '../../db/pool.js';
import { isManagerRole } from '../../lib/account.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm, type AuthUser } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { withTx } from '../../lib/db.js';
import {
  PERMISSIONS,
  ROLE_PRESETS,
  effectivePermissions,
  normalizeOverrides,
  type Permission,
  type Role,
} from '../../lib/permissions.js';

export const usersRouter = Router();
usersRouter.use(authRequired, requirePerm('staff.manage'));

const ROLES = ['owner', 'admin', 'operator', 'master', 'waiter', 'cook'] as const;

function view(r: Record<string, unknown>, openShiftBy: number | null) {
  const role = r.role as Role;
  const overrides = (r.permissions ?? {}) as Record<string, boolean>;
  return {
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    role,
    isActive: r.is_active,
    permissions: effectivePermissions(role, overrides),
    customized: role !== 'owner' && Object.keys(overrides).length > 0,
    discountLimitPct: role === 'owner' ? 100 : r.discount_limit_pct,
    writeoffLimit: role === 'owner' ? null : Number(r.writeoff_limit),
    // Салон: работает мастером и его процент от услуг (роль «Мастер» — всегда мастер)
    isMaster: role === 'master' || !!r.is_master,
    commissionPct: Number(r.commission_pct ?? 0),
    // Входит общим логином аккаунта (основная запись — в другом бизнесе): пароль здесь не меняется
    sharedLogin: r.account_id !== null && r.account_id !== undefined,
    lastSeenAt: r.last_seen_at,
    createdAt: r.created_at,
    onShift: openShiftBy === r.id,
  };
}

usersRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const [users, shift] = await Promise.all([
      query(
        `SELECT id, username, full_name, role, is_active, permissions, discount_limit_pct,
                writeoff_limit, is_master, commission_pct, account_id, last_seen_at, created_at
         FROM users ORDER BY is_active DESC, CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, full_name, username`,
      ),
      query<{ opened_by: number }>(`SELECT opened_by FROM shifts WHERE status = 'open' LIMIT 1`),
    ]);
    // Основные записи, которыми человек входит и в другие бизнесы: пароль здесь тоже не меняется
    const ids = users.rows.filter((r) => r.account_id === null).map((r) => r.id);
    const spans = ids.length
      ? new Set((await asSystem(() => query<{ a: number }>('SELECT DISTINCT account_id AS a FROM users WHERE account_id = ANY($1::int[])', [ids]))).rows.map((r) => r.a))
      : new Set<number>();
    res.json({
      users: users.rows.map((r) => ({ ...view(r, shift.rows[0]?.opened_by ?? null), sharedLogin: r.account_id !== null || spans.has(r.id) })),
      permissions: PERMISSIONS,
      presets: ROLE_PRESETS,
    });
  }),
);

const baseSchema = z.object({
  fullName: z.string().trim().min(1, 'Укажите имя — иначе в отчётах будет анонимный ID').max(100),
  role: z.enum(ROLES),
  permissions: z.array(z.enum(PERMISSIONS)).optional(),
  discountLimitPct: z.number().int().min(0).max(100).optional().default(0),
  writeoffLimit: z.number().int().min(0).optional().default(0),
  isMaster: z.boolean().optional(),
  commissionPct: z.number().min(0, 'Процент — от 0 до 100').max(100, 'Процент — от 0 до 100').optional(),
});

const createSchema = baseSchema.extend({
  username: z
    .string()
    .trim()
    .min(3, 'Логин — минимум 3 символа')
    .max(30)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин — только латиница, цифры и _ . -'),
  password: z.string().min(8, 'Пароль — минимум 8 символов'),
});

/** Кто кого может назначать: владельца и админов — только владелец */
function assertCanAssignRole(actor: AuthUser, role: Role) {
  // Владелец в клубе один — его назначает администратор системы при регистрации клуба
  if (role === 'owner') {
    throw new HttpError(400, 'Владелец в клубе один — назначить ещё одного нельзя', 'ONE_OWNER', 'role');
  }
  if (role === 'admin' && actor.role !== 'owner') {
    throw new HttpError(403, 'Назначать администраторов и владельцев может только владелец', 'FORBIDDEN', 'role');
  }
}

/** Администраторов и владельца меняет только владелец; администратор управляет кассирами */
function assertCanManageUser(actor: AuthUser, targetRole: Role) {
  if ((targetRole === 'owner' || targetRole === 'admin') && actor.role !== 'owner') {
    throw new HttpError(403, targetRole === 'owner' ? 'Владельца меняет только владелец' : 'Администраторов меняет только владелец', 'FORBIDDEN');
  }
}

/**
 * Нельзя выдать больше, чем есть у самого: права, лимит скидки, лимит списаний.
 * Иначе администратор обошёл бы ограничения, которые ему поставил владелец.
 */
function assertWithinOwnRights(
  actor: AuthUser,
  next: { perms: Permission[]; discount: number; writeoff: number },
  prev: { perms: Permission[]; discount: number; writeoff: number } = { perms: [], discount: 0, writeoff: 0 },
) {
  if (actor.role === 'owner') return;
  if (next.perms.some((p) => !prev.perms.includes(p) && !actor.permissions.includes(p))) {
    throw new HttpError(403, 'Нельзя выдать право, которого нет у вас самого', 'FORBIDDEN', 'permissions');
  }
  if (next.discount > prev.discount && next.discount > actor.discountLimitPct) {
    throw new HttpError(403, `Лимит скидки — не больше вашего (${actor.discountLimitPct}%)`, 'FORBIDDEN', 'discountLimitPct');
  }
  if (next.writeoff > prev.writeoff && next.writeoff > actor.writeoffLimit) {
    throw new HttpError(403, 'Лимит списания — не больше вашего', 'FORBIDDEN', 'writeoffLimit');
  }
}

usersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = parseBody(createSchema, req.body);
    const actor = req.user!;
    assertCanAssignRole(actor, b.role);
    // Логин уникален во всей системе — проверяем по всем клубам, не раскрывая чужих данных
    const exists = await asSystem(() => query('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)', [b.username]));
    if (exists.rowCount) throw new HttpError(409, 'Такой логин уже занят', 'DUPLICATE', 'username');

    const overrides = b.role === 'owner' ? {} : normalizeOverrides(b.role, (b.permissions ?? ROLE_PRESETS[b.role]) as Permission[]);
    assertWithinOwnRights(actor, { perms: effectivePermissions(b.role, overrides), discount: b.discountLimitPct, writeoff: b.writeoffLimit });
    const hash = await bcrypt.hash(b.password, 10);
    const { rows } = await query<{ id: number }>(
      `INSERT INTO users (username, password_hash, full_name, role, permissions, discount_limit_pct, writeoff_limit, is_master, commission_pct)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [b.username, hash, b.fullName, b.role, JSON.stringify(overrides), b.discountLimitPct, b.writeoffLimit,
       b.role === 'master' || !!b.isMaster, b.commissionPct ?? 0],
    );
    await audit(pool, actor.id, 'staff.create', 'user', rows[0].id, null, {
      username: b.username,
      role: b.role,
      permissions: effectivePermissions(b.role, overrides),
    });
    res.status(201).json({ id: rows[0].id });
  }),
);

usersRouter.put(
  '/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(baseSchema, req.body);
    const actor = req.user!;
    await withTx(async (client) => {
      const cur = await client.query(
        `SELECT id, role, full_name, permissions, discount_limit_pct, writeoff_limit, is_active, is_master, commission_pct, account_id
         FROM users WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const u = cur.rows[0];
      if (!u) throw new HttpError(404, 'Сотрудник не найден');
      assertCanManageUser(actor, u.role);
      if (b.role !== u.role) assertCanAssignRole(actor, b.role);
      // Общий вход (одним логином в нескольких бизнесах) — только у владельца и администратора:
      // сделать такого человека кассиром нельзя — для работы кассиром заводят отдельный логин
      if (b.role !== u.role && !isManagerRole(b.role) && isManagerRole(u.role)) {
        const shared =
          u.account_id !== null ||
          !!(await asSystem(() => query('SELECT 1 FROM users WHERE account_id = $1 LIMIT 1', [id]))).rowCount;
        if (shared) {
          throw new HttpError(400, 'Этот человек входит общим логином в несколько бизнесов. Кассиром его не сделать — заведите ему отдельный логин для этой работы', 'SHARED_LOGIN', 'role');
        }
      }
      // Нельзя оставить клуб без владельца
      if (u.role === 'owner' && b.role !== 'owner') {
        const owners = await client.query(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'owner' AND is_active`);
        if (owners.rows[0].n <= 1) throw new HttpError(400, 'Нельзя снять роль с последнего владельца', 'LAST_OWNER', 'role');
      }
      const overrides = b.role === 'owner' ? {} : normalizeOverrides(b.role, (b.permissions ?? effectivePermissions(u.role, u.permissions)) as Permission[]);
      const newPerms = effectivePermissions(b.role, overrides);
      assertWithinOwnRights(
        actor,
        { perms: newPerms, discount: b.discountLimitPct, writeoff: b.writeoffLimit },
        { perms: effectivePermissions(u.role, u.permissions), discount: u.discount_limit_pct, writeoff: Number(u.writeoff_limit) },
      );
      // Нельзя снять с себя право управлять сотрудниками
      if (id === actor.id && !newPerms.includes('staff.manage')) {
        throw new HttpError(400, 'Нельзя снять с себя право «Сотрудники»', 'SELF_LOCKOUT', 'permissions');
      }
      const isMaster = b.role === 'master' || (b.isMaster ?? !!u.is_master);
      const pct = b.commissionPct ?? Number(u.commission_pct ?? 0);
      await client.query(
        `UPDATE users SET full_name = $1, role = $2, permissions = $3, discount_limit_pct = $4, writeoff_limit = $5,
                is_master = $7, commission_pct = $8
         WHERE id = $6`,
        [b.fullName, b.role, JSON.stringify(overrides), b.discountLimitPct, b.writeoffLimit, id, isMaster, pct],
      );
      if (isMaster !== !!u.is_master || pct !== Number(u.commission_pct ?? 0)) {
        await audit(client, actor.id, 'staff.master', 'user', id, { isMaster: !!u.is_master, commissionPct: Number(u.commission_pct ?? 0) }, { isMaster, commissionPct: pct });
      }
      const oldPerms = effectivePermissions(u.role, u.permissions);
      if (
        u.role !== b.role ||
        oldPerms.join(',') !== newPerms.join(',') ||
        u.discount_limit_pct !== b.discountLimitPct ||
        Number(u.writeoff_limit) !== b.writeoffLimit
      ) {
        await audit(
          client,
          actor.id,
          'staff.permissions',
          'user',
          id,
          { role: u.role, permissions: oldPerms, discountLimitPct: u.discount_limit_pct, writeoffLimit: Number(u.writeoff_limit) },
          { role: b.role, permissions: newPerms, discountLimitPct: b.discountLimitPct, writeoffLimit: b.writeoffLimit },
        );
      }
    });
    res.json({ ok: true });
  }),
);

usersRouter.post(
  '/:id(\\d+)/password',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(z.object({ newPassword: z.string().min(8, 'Пароль — минимум 8 символов') }), req.body);
    const target = await query<{ role: Role; account_id: number | null }>('SELECT role, account_id FROM users WHERE id = $1', [id]);
    if (!target.rows[0]) throw new HttpError(404, 'Пользователь не найден');
    // Свой пароль — только через «Сменить пароль» с текущим паролем: иначе украденная сессия
    // позволила бы задать новый пароль и забрать аккаунт насовсем
    if (id === req.user!.id) {
      throw new HttpError(400, 'Свой пароль меняйте в Настройки → Аккаунт — с вводом текущего пароля', 'OWN_PASSWORD');
    }
    assertCanManageUser(req.user!, target.rows[0].role);
    // Пароль общий для всех бизнесов человека и хранится в его основной записи
    if (target.rows[0].account_id !== null) {
      throw new HttpError(400, 'Сотрудник входит общим логином из другого своего бизнеса — пароль он меняет сам', 'SHARED_LOGIN');
    }
    const accountId = id;
    // Этим же логином человек входит и в другие бизнесы (например, свой собственный) — сброс пароля здесь
    // открыл бы их владельцу этого бизнеса. Такой пароль меняет только сам человек.
    const elsewhere = await asSystem(() =>
      query('SELECT 1 FROM users WHERE account_id = $1 AND club_id IS DISTINCT FROM $2 LIMIT 1', [accountId, req.user!.clubId]),
    );
    if (elsewhere.rowCount) {
      throw new HttpError(400, 'Этим логином сотрудник входит и в другие бизнесы — пароль он меняет сам', 'SHARED_LOGIN');
    }
    const hash = await bcrypt.hash(b.newPassword, 10);
    // Основная запись может быть в другом бизнесе — системный режим; выходим на всех устройствах во всех бизнесах
    await asSystem(async () => {
      await query('UPDATE users SET password_hash = $1, failed_logins = 0, locked_until = NULL, session_epoch = session_epoch + 1 WHERE id = $2', [hash, accountId]);
      await query(
        `UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'password')
         WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE COALESCE(account_id, id) = $1)`,
        [accountId],
      );
    });
    await audit(pool, req.user!.id, 'staff.password_reset', 'user', id);
    res.json({ ok: true });
  }),
);

// Деактивация вместо удаления: история и авторство в аудите сохраняются
usersRouter.post(
  '/:id(\\d+)/active',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (id === req.user!.id) throw new HttpError(400, 'Нельзя отключить самого себя');
    const b = parseBody(z.object({ isActive: z.boolean() }), req.body);
    const target = await query('SELECT role FROM users WHERE id = $1', [id]);
    if (!target.rows[0]) throw new HttpError(404, 'Пользователь не найден');
    assertCanManageUser(req.user!, target.rows[0].role);
    if (target.rows[0].role === 'owner') {
      if (!b.isActive) {
        const owners = await query(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'owner' AND is_active`);
        if (owners.rows[0].n <= 1) throw new HttpError(400, 'Нельзя отключить последнего владельца', 'LAST_OWNER');
      }
    }
    if (!b.isActive) {
      // Иначе смена осталась бы открытой на человека, который уже не может войти
      const shift = await query(`SELECT 1 FROM shifts WHERE status = 'open' AND opened_by = $1`, [id]);
      if (shift.rowCount) throw new HttpError(400, 'У сотрудника открыта смена — сначала сдайте её', 'SHIFT_OPEN');
    }
    await query('UPDATE users SET is_active = $1 WHERE id = $2', [b.isActive, id]);
    if (!b.isActive) await query(`UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'staff_off') WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
    await audit(pool, req.user!.id, b.isActive ? 'staff.activate' : 'staff.deactivate', 'user', id);
    res.json({ ok: true });
  }),
);


/* ====== Администратор из другого бизнеса владельца: один вход на оба бизнеса, без пароля ====== */

/** Администраторы других бизнесов этого владельца, которых ещё нет здесь */
usersRouter.get(
  '/attachable-admins',
  asyncHandler(async (req, res) => {
    const actor = req.user!;
    if (actor.role !== 'owner') {
      res.json([]);
      return;
    }
    const { rows } = await asSystem(() =>
      query<{ account: number; username: string; full_name: string; business: string }>(
        `SELECT DISTINCT ON (COALESCE(a.account_id, a.id)) COALESCE(a.account_id, a.id) AS account, acc.username,
                COALESCE(NULLIF(a.full_name, ''), acc.full_name) AS full_name, c.name AS business
         FROM users o
         JOIN users a ON a.club_id = o.club_id AND a.role = 'admin' AND a.is_active
         JOIN users acc ON acc.id = COALESCE(a.account_id, a.id)
         JOIN clubs c ON c.id = a.club_id
         WHERE COALESCE(o.account_id, o.id) = $1 AND o.role = 'owner' AND o.is_active AND o.club_id <> $2
           AND NOT EXISTS (SELECT 1 FROM users x WHERE x.club_id = $2 AND COALESCE(x.account_id, x.id) = COALESCE(a.account_id, a.id))
         ORDER BY COALESCE(a.account_id, a.id), a.id`,
        [actor.accountId, actor.clubId],
      ),
    );
    res.json(rows.map((r) => ({ accountId: r.account, username: r.username, fullName: r.full_name, business: r.business })));
  }),
);

/** Сделать администратором здесь человека, который уже администратор в другом бизнесе этого владельца */
usersRouter.post(
  '/attach-admin',
  asyncHandler(async (req, res) => {
    const actor = req.user!;
    if (actor.role !== 'owner') throw new HttpError(403, 'Администратора из другого бизнеса добавляет владелец', 'FORBIDDEN');
    const { accountId } = parseBody(z.object({ accountId: z.number().int().positive() }), req.body);
    const id = await asSystem(async () => {
      // Человек — администратор в бизнесе, где владельцем этот же аккаунт
      const ok = await query<{ username: string; full_name: string }>(
        `SELECT acc.username, COALESCE(NULLIF(a.full_name, ''), acc.full_name) AS full_name
         FROM users a JOIN users acc ON acc.id = COALESCE(a.account_id, a.id)
         JOIN users o ON o.club_id = a.club_id AND o.role = 'owner' AND o.is_active AND COALESCE(o.account_id, o.id) = $2
         WHERE COALESCE(a.account_id, a.id) = $1 AND a.role = 'admin' AND a.is_active AND a.club_id <> $3
         LIMIT 1`,
        [accountId, actor.accountId, actor.clubId],
      );
      if (!ok.rows[0]) throw new HttpError(404, 'Этот человек не администратор в другом вашем бизнесе', 'NOT_FOUND');
      const here = await query('SELECT 1 FROM users WHERE club_id = $1 AND COALESCE(account_id, id) = $2', [actor.clubId, accountId]);
      if (here.rowCount) throw new HttpError(409, 'Этот человек уже есть в сотрудниках этого бизнеса', 'DUPLICATE');
      const r = await query<{ id: number }>(
        `INSERT INTO users (club_id, account_id, username, password_hash, full_name, role, permissions)
         VALUES ($1, $2, $3, NULL, $4, 'admin', '{}') RETURNING id`,
        [actor.clubId, accountId, ok.rows[0].username, ok.rows[0].full_name],
      );
      return r.rows[0].id;
    });
    await audit(pool, actor.id, 'staff.attach_admin', 'user', id, null, { accountId });
    res.status(201).json({ id });
  }),
);
