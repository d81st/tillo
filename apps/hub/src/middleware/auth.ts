import jwt from 'jsonwebtoken';
import type { Industry } from '../catalog/directions.js';
import { config } from '../config.js';
import { HttpError } from './errors.js';
import { asSystem, query } from '../db/pool.js';
import { effectivePermissions, type Permission, type Role } from '../core/lib/permissions.js';
import { PERM_MODULE, type ModuleKey } from '../core/lib/modules.js';
import { DEFAULT_GRACE_DAYS, subscriptionOf, type Subscription } from '../core/lib/subscription.js';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  permissions: Permission[];
  discountLimitPct: number;
  writeoffLimit: number;
  /** Владелец сам работает за кассой (настройка бизнеса): права администратора в придачу к своим. У остальных — false */
  ownerWorks: boolean;
  /** Клуб сотрудника; у суперадмина — null */
  businessId: number | null;
  businessName: string | null;
  businessBlocked: boolean;
  /** Временный пароль: до смены доступны только rpc.auth.me, changePassword и logout */
  mustChangePassword: boolean;
  /** Включённые модули клуба (у суперадмина — пусто) */
  modules: ModuleKey[];
  /** Отрасль клуба: подписи на экране */
  industry: Industry;
  /** Владелец уже прошёл окно первого входа */
  onboardingDone: boolean;
  /** Основная запись аккаунта (логин и пароль): одна на все бизнесы человека */
  accountId: number;
  /** Поколение сессии аккаунта. Не совпало с токеном — вход погашен */
  sessionEpoch: number;
  /** Автовыход при простое в этом бизнесе, минут; 0 — выключен */
  idleLogoutMin: number;
  /** Подписка бизнеса: пробный период, оплата, только просмотр */
  subscription: Subscription;
}

export function signToken(user: { id: number; username: string; role: Role; sessionEpoch: number }): string {
  return jwt.sign({ sub: user.id, username: user.username, role: user.role, sv: user.sessionEpoch }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.accessTtl,
  } as jwt.SignOptions);
}

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  permissions: Record<string, boolean> | null;
  discount_limit_pct: number;
  writeoff_limit: string;
  business_id: number | null;
  business_name: string | null;
  business_status: string | null;
  must_change_password: boolean;
  last_seen_at: Date | null;
  modules: ModuleKey[] | null;
  onboarding_done: boolean | null;
  industry: string | null;
  account_id: number;
  idle_logout_min: number | null;
  owner_works: boolean | null;
  session_epoch: number;
  billing_free: boolean | null;
  trial_until: Date | null;
  paid_until: Date | null;
  plan_name: string | null;
  grace_days: number | null;
}

/** Пользователь по id из токена — в системном режиме: клуб ещё не известен */
/**
 * Экран при открытии шлёт 8–10 запросов сразу, и каждый проверяет сотрудника в базе. Одновременные проверки
 * одного сотрудника делят один запрос: результат тот же (данные на ту же секунду), а запрос к базе — один.
 * Кэша между запросами нет — заблокированный работник по-прежнему теряет доступ сразу.
 */
const inFlight = new Map<number, Promise<AuthUser | null>>();

export function loadAuthUser(id: number): Promise<AuthUser | null> {
  const running = inFlight.get(id);
  if (running) return running;
  const p = loadAuthUserOnce(id).finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

async function loadAuthUserOnce(id: number): Promise<AuthUser | null> {
  const { rows } = await asSystem(() =>
    query<UserRow>(
      `SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.permissions, u.discount_limit_pct, u.writeoff_limit,
              u.business_id, c.name AS business_name, c.status AS business_status, a.must_change_password, u.last_seen_at,
              bs.modules, bs.onboarding_done, bs.industry, bs.idle_logout_min, bs.owner_works, a.id AS account_id,
              a.session_epoch, c.billing_free, c.trial_until, c.paid_until, bp.name AS plan_name, ps.grace_days
       FROM users u LEFT JOIN businesses c ON c.id = u.business_id
       LEFT JOIN business_settings bs ON bs.business_id = u.business_id
       LEFT JOIN billing_plans bp ON bp.id = c.plan_id
       LEFT JOIN platform_settings ps ON ps.id = 1
       -- Временный пароль — у основной записи аккаунта: он общий для всех бизнесов
       JOIN users a ON a.id = COALESCE(u.account_id, u.id)
       WHERE u.id = $1`,
      [id],
    ),
  );
  const r = rows[0];
  if (!r || !r.is_active) return null;
  const ownerWorks = r.role === 'owner' && !!r.owner_works;
  return {
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    role: r.role,
    permissions: effectivePermissions(r.role, r.permissions, ownerWorks),
    ownerWorks,
    discountLimitPct: r.role === 'owner' ? 100 : r.discount_limit_pct,
    writeoffLimit: r.role === 'owner' ? Number.MAX_SAFE_INTEGER : Number(r.writeoff_limit),
    businessId: r.business_id,
    businessName: r.business_name,
    businessBlocked: r.business_status === 'blocked',
    mustChangePassword: r.must_change_password,
    modules: r.modules ?? [],
    industry: (r.industry ?? 'game_club') as Industry,
    onboardingDone: r.onboarding_done ?? true,
    accountId: r.account_id,
    sessionEpoch: r.session_epoch ?? 0,
    idleLogoutMin: r.idle_logout_min ?? 0,
    // У администратора системы бизнеса нет — подписка его не касается
    subscription: subscriptionOf(r.business_id === null ? { billing_free: true, trial_until: null, paid_until: null } : r, r.grace_days ?? DEFAULT_GRACE_DAYS),
    lastSeenAt: r.last_seen_at,
  } as AuthUser;
}

/**
 * Пока пароль временный, открыты только эти функции. Путь функции для проверок — /api/<ветка>/<функция>
 * (rpc.auth.me → /api/auth/me, http/rpc.ts), у адресов — сам адрес.
 */
const PASSWORD_CHANGE_ALLOWED = ['/api/auth/me', '/api/auth/changePassword', '/api/auth/logout'];

/**
 * Подписка закончилась: данные видны (GET), менять нельзя. Открытыми остаются вход и пароль,
 * переход в другой свой бизнес и сама подписка — иначе из этого состояния не выйти.
 */
const EXPIRED_WRITE_ALLOWED = ['/api/auth/', '/api/account/', '/api/billing/'];
const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/**
 * Сотрудник по заголовку Authorization: токен, свежие роль и права из базы, ограничения входа. Бросает HttpError.
 * Общая для маршрутов Express (authRequired) и родных маршрутов Fastify (http/native.ts).
 */
export async function authenticate(authorization: string | undefined, method: string, path: string): Promise<AuthUser> {
  const header = authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new HttpError(401, 'Требуется авторизация', 'AUTH_REQUIRED');
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch {
    throw new HttpError(401, 'Сессия истекла, войдите заново', 'TOKEN_EXPIRED');
  }
  // Свежие роль, права и статус из базы: заблокированный работник теряет доступ сразу
  const id = Number(payload.sub);
  const user = await loadAuthUser(id);
  if (!user) throw new HttpError(401, 'Аккаунт не найден или заблокирован', 'AUTH_REQUIRED');
  assertBusinessOpen(user);
  // Старый токен без sv — поколение 0, так сессии до этой миграции доживают свой срок
  const sv = payload.sv === undefined || payload.sv === null ? 0 : Number(payload.sv);
  if (!Number.isInteger(sv) || sv !== user.sessionEpoch) throw new HttpError(401, 'Сессия истекла, войдите заново', 'SESSION_REVOKED');
  if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.includes(path)) {
    throw new HttpError(403, 'Сначала смените временный пароль', 'PASSWORD_CHANGE_REQUIRED');
  }
  // Суперадмин работает только с регистрацией клубов — данные клубов ему недоступны
  if (user.role === 'superadmin' && !path.startsWith('/api/auth/') && !path.startsWith('/api/platform/')) {
    throw new HttpError(403, 'Администратор системы не имеет доступа к данным клубов', 'PLATFORM_ONLY');
  }
  assertSubscribed(user, method, path);
  // «Последняя активность» — не чаще раза в минуту
  const seen = (user as AuthUser & { lastSeenAt: Date | null }).lastSeenAt;
  if (!seen || Date.now() - new Date(seen).getTime() > 60_000) {
    asSystem(() => query('UPDATE users SET last_seen_at = now() WHERE id = $1', [id])).catch(() => {});
  }
  return user;
}

export function assertBusinessOpen(user: AuthUser): void {
  if (user.businessBlocked) throw new HttpError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'BUSINESS_BLOCKED');
}

/** Подписка закончилась — менять данные нельзя */
export function assertSubscribed(user: AuthUser, method: string, path: string): void {
  if (user.subscription.readOnly && !READ_METHODS.includes(method) && !EXPIRED_WRITE_ALLOWED.some((p) => path.startsWith(p))) {
    throw new HttpError(
      402,
      user.role === 'owner'
        ? 'Подписка закончилась: данные доступны для просмотра. Продлите подписку в Настройки → Подписка.'
        : 'Подписка бизнеса закончилась: данные доступны только для просмотра. Обратитесь к владельцу.',
      'SUBSCRIPTION_EXPIRED',
    );
  }
}

/** Только для администратора системы (guard родных маршрутов: платформа и её тарифы) */
export function superadminOnly(user: AuthUser) {
  if (user.role !== 'superadmin') throw new HttpError(403, 'Только для администратора системы', 'FORBIDDEN');
}

/** Право действует, если оно выдано и его модуль включён (выключили «Долги» — «В долг» недоступен везде) */
export function can(user: AuthUser | undefined, perm: Permission): boolean {
  if (!user || !user.permissions.includes(perm)) return false;
  const m = PERM_MODULE[perm];
  return !m || user.modules.includes(m);
}

/** Кто принимает деньги на кассе: видит продажи, сессии и онлайн-оплаты. Официант, мастер и повар без права оплаты — нет */
export const MONEY_PERMS = [
  'session.start', 'session.close', 'session.void', 'bar.sell', 'sales.refund', 'debts.manage', 'reports.view', 'settings.manage',
  'visits.pay', 'orders.pay', 'shop.pay', 'hotel.pay', 'school.pay',
] as const satisfies readonly Permission[];

/** Права, с которыми сотрудник работает с деньгами клиентов (долг, лимит, история оплат). Без них — только имя и телефон */
export const CUSTOMER_MONEY_PERMS = [
  'session.start', 'session.close', 'bar.sell', 'debts.manage', 'debts.approve', 'reports.view', 'settings.manage',
  'visits.manage', 'visits.pay', 'orders.pay', 'shop.manage', 'shop.pay', 'hotel.manage', 'hotel.pay', 'school.manage', 'school.pay',
] as const satisfies readonly Permission[];

export function seesCustomerMoney(user: AuthUser | undefined): boolean {
  return CUSTOMER_MONEY_PERMS.some((p) => can(user, p));
}

/** Требует хотя бы одно из прав */
/**
 * Видит деньги смены (выручка, наличные в кассе): кто ведёт смену или смотрит отчёты. Мастеру, учителю,
 * официанту и повару сумм не показываем — им достаточно знать, что смена открыта
 */
export function seesShiftMoney(user: AuthUser | undefined): boolean {
  return (['shift.open', 'shift.close', 'shift.confirm', 'reports.view'] as const).some((p) => can(user, p));
}

export function assertPerm(user: AuthUser | undefined, perm: Permission, message?: string) {
  if (!can(user, perm)) throw new HttpError(403, message ?? 'Недостаточно прав для этого действия', 'FORBIDDEN');
}

/** Владелец-наблюдатель: в работу смены не вмешивается, руками ничего не двигает. Включил «Я сам работаю за кассой» — уже нет */
export const watches = (user: Pick<AuthUser, 'role' | 'ownerWorks'>): boolean => user.role === 'owner' && !user.ownerWorks;

export function isManager(user: AuthUser | undefined): boolean {
  return !!user && (user.role === 'owner' || user.role === 'admin');
}
