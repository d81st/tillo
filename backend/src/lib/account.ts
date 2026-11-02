import { asSystem, query } from '../db/pool.js';
import { effectivePermissions, type Permission, type Role } from './permissions.js';
import { PERM_MODULE, type ModuleKey } from './modules.js';

/**
 * Аккаунт — один вход на несколько бизнесов (миграция 022).
 * Основная запись сотрудника хранит логин и пароль; в других бизнесах у человека
 * связанные записи (account_id = id основной) — со своей ролью и правами в каждом.
 */
export interface Membership {
  /** Запись сотрудника в этом бизнесе */
  memberId: number;
  clubId: number;
  name: string;
  industry: string;
  role: Role;
  isActive: boolean;
  blocked: boolean;
  /** Может смотреть отчёты в этом бизнесе (право выдано и модуль включён) */
  canReports: boolean;
  modules: ModuleKey[];
}

interface MemberRow {
  id: number;
  club_id: number;
  role: Role;
  is_active: boolean;
  permissions: Record<string, boolean> | null;
  name: string;
  status: string;
  industry: string | null;
  modules: ModuleKey[] | null;
  owner_works: boolean | null;
}

function allowed(role: Role, overrides: Record<string, boolean> | null, modules: ModuleKey[], perm: Permission, ownerWorks = false): boolean {
  if (!effectivePermissions(role, overrides, { ownerWorks }).includes(perm)) return false;
  const m = PERM_MODULE[perm];
  return !m || modules.includes(m);
}

/**
 * Один вход на несколько бизнесов — только у тех, кто управляет: владелец и администратор.
 * Кассир, мастер, официант и повар работают в одном бизнесе; в другом бизнесе у них отдельный логин —
 * чтобы смены, касса и продажи разных бизнесов не смешивались на одном экране.
 */
export const MANAGER_ROLES: readonly Role[] = ['owner', 'admin'];
export const isManagerRole = (r: Role | string) => (MANAGER_ROLES as readonly string[]).includes(r);

/** id основной записи аккаунта по любой его записи */
export async function accountIdOf(memberId: number): Promise<number | null> {
  const { rows } = await asSystem(() =>
    query<{ aid: number }>('SELECT COALESCE(account_id, id) AS aid FROM users WHERE id = $1', [memberId]),
  );
  return rows[0]?.aid ?? null;
}

/** Все бизнесы аккаунта: сначала основной, потом в порядке подключения */
export async function accountMemberships(memberId: number): Promise<Membership[]> {
  const { rows } = await asSystem(() =>
    query<MemberRow>(
      `SELECT u.id, u.club_id, u.role, u.is_active, u.permissions, c.name, c.status, bs.industry, bs.modules, bs.owner_works
       FROM users u
       JOIN clubs c ON c.id = u.club_id
       LEFT JOIN business_settings bs ON bs.club_id = u.club_id
       WHERE COALESCE(u.account_id, u.id) = (SELECT COALESCE(account_id, id) FROM users WHERE id = $1)
       ORDER BY u.account_id NULLS FIRST, u.id`,
      [memberId],
    ),
  );
  return rows.map((r) => ({
    memberId: r.id,
    clubId: r.club_id,
    name: r.name,
    industry: r.industry ?? 'game_club',
    role: r.role,
    isActive: r.is_active,
    blocked: r.status === 'blocked',
    canReports: allowed(r.role, r.permissions, r.modules ?? [], 'reports.view', !!r.owner_works),
    modules: r.modules ?? [],
  }));
}

/** Куда открыть вход: последний бизнес, иначе основной, иначе любой доступный */
export async function pickLoginMember(accountId: number): Promise<number | null> {
  const { rows } = await asSystem(() =>
    query<{ id: number }>(
      `SELECT u.id
       FROM users u JOIN clubs c ON c.id = u.club_id
       WHERE COALESCE(u.account_id, u.id) = $1 AND u.is_active AND c.status <> 'blocked'
         -- В другие бизнесы вход открывается только туда, где человек управляет; основная запись — всегда
         AND (u.account_id IS NULL OR u.role IN ('owner', 'admin'))
       ORDER BY (u.id = (SELECT last_member_id FROM users WHERE id = $1)) DESC, u.account_id NULLS FIRST, u.id
       LIMIT 1`,
      [accountId],
    ),
  );
  return rows[0]?.id ?? null;
}

/**
 * Для шапки и переключателя: активные бизнесы, где человек управляет (владелец, администратор).
 * Кассиру и другим рядовым ролям — только его текущий бизнес: переключателя у них нет.
 */
export async function accountBusinesses(memberId: number) {
  const list = await accountMemberships(memberId);
  const me = list.find((m) => m.memberId === memberId);
  const manager = !!me && isManagerRole(me.role);
  return list
    .filter((m) => m.isActive && (m.memberId === memberId || (manager && isManagerRole(m.role))))
    .map((m) => ({ clubId: m.clubId, name: m.name, industry: m.industry, role: m.role, blocked: m.blocked, canReports: m.canReports }));
}
