import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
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

const ROLES = ['owner', 'admin', 'operator'] as const;

function view(r: Record<string, unknown>, openShiftBy: number | null) {
  const role = r.role as Role;
  const overrides = (r.permissions ?? {}) as Record<string, boolean>;
  return {
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    role,
    isActive: r.is_active,
    telegramId: r.telegram_id === null ? null : String(r.telegram_id),
    permissions: effectivePermissions(role, overrides),
    customized: role !== 'owner' && Object.keys(overrides).length > 0,
    discountLimitPct: role === 'owner' ? 100 : r.discount_limit_pct,
    writeoffLimit: role === 'owner' ? null : Number(r.writeoff_limit),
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
        `SELECT id, username, full_name, role, is_active, telegram_id, permissions, discount_limit_pct,
                writeoff_limit, last_seen_at, created_at
         FROM users ORDER BY is_active DESC, CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, full_name, username`,
      ),
      query<{ opened_by: number }>(`SELECT opened_by FROM shifts WHERE status = 'open' LIMIT 1`),
    ]);
    res.json({
      users: users.rows.map((r) => view(r, shift.rows[0]?.opened_by ?? null)),
      permissions: PERMISSIONS,
      presets: ROLE_PRESETS,
    });
  }),
);

const telegramIdSchema = z
  .string()
  .trim()
  .regex(/^\d{5,15}$/, 'Telegram ID — только цифры')
  .optional()
  .or(z.literal(''));

const baseSchema = z.object({
  fullName: z.string().trim().min(1, 'Укажите имя — иначе в отчётах будет анонимный ID').max(100),
  role: z.enum(ROLES),
  permissions: z.array(z.enum(PERMISSIONS)).optional(),
  discountLimitPct: z.number().int().min(0).max(100).optional().default(0),
  writeoffLimit: z.number().int().min(0).optional().default(0),
  telegramId: telegramIdSchema,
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
  if ((role === 'owner' || role === 'admin') && actor.role !== 'owner') {
    throw new HttpError(403, 'Назначать администраторов и владельцев может только владелец', 'FORBIDDEN', 'role');
  }
}

async function assertTelegramFree(telegramId: string, exceptId: number | null) {
  const dup = await query('SELECT id FROM users WHERE telegram_id = $1 AND ($2::int IS NULL OR id <> $2)', [telegramId, exceptId]);
  if (dup.rowCount) throw new HttpError(409, 'Этот Telegram ID уже у другого сотрудника', 'DUPLICATE', 'telegramId');
}

usersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const b = parseBody(createSchema, req.body);
    const actor = req.user!;
    assertCanAssignRole(actor, b.role);
    const exists = await query('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)', [b.username]);
    if (exists.rowCount) throw new HttpError(409, 'Такой логин уже занят', 'DUPLICATE', 'username');
    if (b.telegramId) await assertTelegramFree(b.telegramId, null);

    const overrides = b.role === 'owner' ? {} : normalizeOverrides(b.role, (b.permissions ?? ROLE_PRESETS[b.role]) as Permission[]);
    const hash = await bcrypt.hash(b.password, 10);
    const { rows } = await query<{ id: number }>(
      `INSERT INTO users (username, password_hash, full_name, role, permissions, discount_limit_pct, writeoff_limit, telegram_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [b.username, hash, b.fullName, b.role, JSON.stringify(overrides), b.discountLimitPct, b.writeoffLimit, b.telegramId || null],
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
        `SELECT id, role, full_name, permissions, discount_limit_pct, writeoff_limit, telegram_id, is_active
         FROM users WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const u = cur.rows[0];
      if (!u) throw new HttpError(404, 'Сотрудник не найден');
      if (u.role === 'owner' && actor.role !== 'owner') {
        throw new HttpError(403, 'Владельца может изменить только владелец', 'FORBIDDEN');
      }
      if (b.role !== u.role) assertCanAssignRole(actor, b.role);
      // Нельзя оставить клуб без владельца
      if (u.role === 'owner' && b.role !== 'owner') {
        const owners = await client.query(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'owner' AND is_active`);
        if (owners.rows[0].n <= 1) throw new HttpError(400, 'Нельзя снять роль с последнего владельца', 'LAST_OWNER', 'role');
      }
      const overrides = b.role === 'owner' ? {} : normalizeOverrides(b.role, (b.permissions ?? effectivePermissions(u.role, u.permissions)) as Permission[]);
      const newPerms = effectivePermissions(b.role, overrides);
      // Нельзя снять с себя право управлять сотрудниками
      if (id === actor.id && !newPerms.includes('staff.manage')) {
        throw new HttpError(400, 'Нельзя снять с себя право «Сотрудники»', 'SELF_LOCKOUT', 'permissions');
      }
      // Telegram ID неизменяем: задать можно, только если он пуст (сменить — через «Сбросить»)
      let telegramId = u.telegram_id === null ? null : String(u.telegram_id);
      if (b.telegramId && b.telegramId !== telegramId) {
        if (telegramId !== null) throw new HttpError(400, 'Telegram ID нельзя изменить — сбросьте и пригласите заново', 'IMMUTABLE', 'telegramId');
        await assertTelegramFree(b.telegramId, id);
        telegramId = b.telegramId;
      }
      await client.query(
        `UPDATE users SET full_name = $1, role = $2, permissions = $3, discount_limit_pct = $4, writeoff_limit = $5, telegram_id = $6
         WHERE id = $7`,
        [b.fullName, b.role, JSON.stringify(overrides), b.discountLimitPct, b.writeoffLimit, telegramId, id],
      );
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
    const target = await query('SELECT role FROM users WHERE id = $1', [id]);
    if (!target.rows[0]) throw new HttpError(404, 'Пользователь не найден');
    if (target.rows[0].role === 'owner' && req.user!.role !== 'owner') {
      throw new HttpError(403, 'Пароль владельца меняет только владелец', 'FORBIDDEN');
    }
    const hash = await bcrypt.hash(b.newPassword, 10);
    await query('UPDATE users SET password_hash = $1, failed_logins = 0, locked_until = NULL WHERE id = $2', [hash, id]);
    await query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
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
    if (target.rows[0].role === 'owner') {
      if (req.user!.role !== 'owner') throw new HttpError(403, 'Владельца может отключить только владелец', 'FORBIDDEN');
      if (!b.isActive) {
        const owners = await query(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'owner' AND is_active`);
        if (owners.rows[0].n <= 1) throw new HttpError(400, 'Нельзя отключить последнего владельца', 'LAST_OWNER');
      }
    }
    await query('UPDATE users SET is_active = $1 WHERE id = $2', [b.isActive, id]);
    if (!b.isActive) await query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    await audit(pool, req.user!.id, b.isActive ? 'staff.activate' : 'staff.deactivate', 'user', id);
    res.json({ ok: true });
  }),
);

// Сброс Telegram ID — для переприглашения
usersRouter.post(
  '/:id(\\d+)/telegram/reset',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const cur = await query('SELECT telegram_id, role FROM users WHERE id = $1', [id]);
    if (!cur.rows[0]) throw new HttpError(404, 'Пользователь не найден');
    if (cur.rows[0].role === 'owner' && req.user!.role !== 'owner') throw new HttpError(403, 'Недостаточно прав', 'FORBIDDEN');
    await query('UPDATE users SET telegram_id = NULL WHERE id = $1', [id]);
    await audit(pool, req.user!.id, 'staff.telegram_reset', 'user', id, { telegramId: cur.rows[0].telegram_id }, null);
    res.json({ ok: true });
  }),
);
