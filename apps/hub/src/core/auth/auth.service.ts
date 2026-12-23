import { createHash } from 'node:crypto';
import { query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { loadAuthUser, type AuthUser } from '../../middleware/auth.js';
import { accountBusinesses, isManagerRole, pickLoginMember } from '../lib/account.js';
import { hashPassword, needsRehash, passwordMatches } from '../lib/password.js';
import { isoDates } from '../lib/iso.js';

/** Неудачи старше этого срока забываются: опечатки утром не копятся к вечеру */
const FAIL_MEMORY_MS = 30 * 60 * 1000;

/**
 * Пауза после неверного пароля — по числу неудач подряд (по логину, с любого адреса): первые четыре без паузы, дальше
 * 30 секунд, минута, 2 минуты и не больше 5 минут. Кассир с опечаткой ждёт полминуты; перебор пароля — не больше
 * 12 попыток в час, а не тысячи. Долгой блокировки нет: иначе чужой человек мог бы закрыть кассиру вход на вечерний пик.
 */
export function loginPauseSeconds(failed: number): number {
  if (failed < 5) return 0;
  return [30, 60, 120][failed - 5] ?? 300;
}

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Ошибка сессии: clearCookie — стереть refresh-cookie у этого устройства перед ответом */
export class SessionError extends HttpError {
  constructor(status: number, message: string, code: string, readonly clearCookie: boolean) {
    super(status, message, code);
  }
}

/**
 * Две вкладки могут обновить один и тот же refresh почти одновременно.
 * Повтор в этом окне — гонка, а не кража. Позже — гасим все сессии входа.
 * В тестах окно можно обнулить через REFRESH_REUSE_GRACE_MS.
 */
function reuseGraceMs(): number {
  const n = Number(process.env.REFRESH_REUSE_GRACE_MS ?? 30_000);
  return Number.isFinite(n) && n >= 0 ? n : 30_000;
}

/** Смена пароля и повтор украденного refresh: старые access- и refresh-токены всего аккаунта больше не действуют */
async function endAccountSessions(accountId: number, reason: string) {
  await query('UPDATE users SET session_epoch = session_epoch + 1 WHERE id = $1', [accountId]);
  await query(
    `UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, $2)
     WHERE revoked_at IS NULL
       AND user_id IN (SELECT id FROM users WHERE COALESCE(account_id, id) = $1)`,
    [accountId, reason],
  );
}

/** Погасить refresh этого устройства (выход, переключение бизнеса) */
export async function revokeRefresh(token: string, reason: 'logout' | 'switch') {
  await query(`UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, $2) WHERE token_hash = $1`, [hashToken(token), reason]);
}

/**
 * Проверка логина и пароля с короткой паузой после пяти неудач подряд (`loginPauseSeconds`).
 * Возвращает запись сотрудника, в которую входим: несколько бизнесов — последний, где он активен и бизнес не заблокирован.
 */
export async function verifyCredentials(username: string, password: string): Promise<number> {
  // Логин без учёта регистра и случайных пробелов (телефонные клавиатуры)
  const { rows } = await query<{
    id: number;
    password_hash: string;
    role: string;
    failed_logins: number;
    locked_until: Date | null;
    last_failed_at: Date | null;
  }>(
    // Пароль — только у основной записи аккаунта; связанные записи в других бизнесах без пароля
    `SELECT id, password_hash, role, failed_logins, locked_until, last_failed_at FROM users
     WHERE LOWER(username) = LOWER($1) AND account_id IS NULL`,
    [username.trim()],
  );
  const user = rows[0];
  if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    const secs = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 1000);
    throw new HttpError(429, `Слишком много неверных паролей. Подождите ${secs < 60 ? `${secs} сек.` : `${Math.ceil(secs / 60)} мин.`}`, 'LOCKED');
  }
  if (!(await passwordMatches(user?.password_hash, password)) || !user) {
    if (user) {
      const recent = user.last_failed_at && Date.now() - new Date(user.last_failed_at).getTime() < FAIL_MEMORY_MS;
      const failed = (recent ? user.failed_logins : 0) + 1;
      const pause = loginPauseSeconds(failed);
      await query(
        `UPDATE users SET failed_logins = $1, last_failed_at = now(),
                locked_until = CASE WHEN $2::int > 0 THEN now() + make_interval(secs => $2::int) ELSE NULL END
         WHERE id = $3`,
        [failed, pause, user.id],
      );
    }
    throw new HttpError(401, 'Неверный логин или пароль', 'BAD_CREDENTIALS');
  }
  await query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_failed_at = NULL WHERE id = $1', [user.id]);
  // Старый хеш (bcrypt) — пересчитать новым, пока пароль под рукой: следующий вход уже не держит сервер (глава 32)
  if (needsRehash(user.password_hash)) {
    await query('UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3', [await hashPassword(password), user.id, user.password_hash]);
  }
  // Доступного бизнеса нет — вход основной записи объяснит причину (сотрудник отключён / бизнес заблокирован)
  return user.role === 'superadmin' ? user.id : ((await pickLoginMember(user.id)) ?? user.id);
}

/**
 * Ротация refresh: погасить предъявленный и вернуть пользователя для нового.
 * Один победитель: повтор того же refresh уже не находит строку с revoked_at IS NULL.
 */
export async function claimRefresh(token: string): Promise<AuthUser & { deviceId: number | null }> {
  const hash = hashToken(token);
  const { rows: claimed } = await query<{ user_id: number; device_id: number | null }>(
    `UPDATE refresh_tokens SET revoked_at = now()
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
     RETURNING user_id, device_id`,
    [hash],
  );
  if (!claimed[0]) {
    const { rows } = await query<{ user_id: number; revoked_at: Date | null }>(
      'SELECT user_id, revoked_at FROM refresh_tokens WHERE token_hash = $1 AND expires_at > now()',
      [hash],
    );
    const row = rows[0];
    if (row?.revoked_at) {
      const age = Date.now() - new Date(row.revoked_at).getTime();
      if (age >= reuseGraceMs()) {
        const { rows: acc } = await query<{ id: number }>('SELECT COALESCE(account_id, id) AS id FROM users WHERE id = $1', [row.user_id]);
        if (acc[0]) await endAccountSessions(acc[0].id, 'reuse');
        throw new SessionError(401, 'Сессия закрыта: этот вход использовали повторно. Войдите заново.', 'SESSION_REUSE', true);
      }
      // Куку не трогаем: её только что заменила вкладка, которая успела обновить сессию
      throw new SessionError(401, 'Сессия уже обновлена в другой вкладке', 'REFRESH_RACE', false);
    }
    throw new SessionError(401, 'Сессия истекла, войдите заново', 'NO_REFRESH', true);
  }
  const user = await loadAuthUser(claimed[0].user_id);
  if (!user) throw new SessionError(401, 'Аккаунт не найден или заблокирован', 'BLOCKED', true);
  if (user.businessBlocked) throw new SessionError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'BUSINESS_BLOCKED', true);
  return { ...user, deviceId: claimed[0].device_id };
}

/** Устройство, к которому привязан этот refresh (выход и переключение бизнеса на кассе) */
export async function refreshDeviceId(token: string): Promise<number | null> {
  const { rows } = await query<{ device_id: number | null }>('SELECT device_id FROM refresh_tokens WHERE token_hash = $1', [hashToken(token)]);
  return rows[0]?.device_id ?? null;
}

/** Запись этого входа в другом бизнесе — переключаться можно только туда, где человек управляет */
export async function switchTarget(accountId: number, businessId: number): Promise<number> {
  const { rows } = await query<{ id: number; is_active: boolean; status: string; role: string }>(
    `SELECT u.id, u.is_active, c.status, u.role FROM users u JOIN businesses c ON c.id = u.business_id
     WHERE COALESCE(u.account_id, u.id) = $1 AND u.business_id = $2`,
    [accountId, businessId],
  );
  const m = rows[0];
  if (!m || !m.is_active) throw new HttpError(404, 'Этого бизнеса нет в вашем аккаунте', 'NOT_MEMBER');
  if (!isManagerRole(m.role)) throw new HttpError(403, 'В этом бизнесе у вас роль сотрудника — войдите его отдельным логином', 'NOT_MANAGER');
  if (m.status === 'blocked') throw new HttpError(403, 'Бизнес заблокирован. Обратитесь к администратору системы.', 'BUSINESS_BLOCKED');
  return m.id;
}

/** Вошли со страницы бизнеса: если человек им управляет — в него; иначе вход как обычно, в свой бизнес */
export async function memberOnPage(memberId: number, slug: string): Promise<number> {
  const { rows } = await query<{ id: number; role: string }>(
    `SELECT t.id, t.role FROM users m
     JOIN users t ON COALESCE(t.account_id, t.id) = COALESCE(m.account_id, m.id) AND t.is_active
     JOIN businesses b ON b.id = t.business_id AND b.status = 'active'
     JOIN business_brand br ON br.business_id = b.id
     WHERE m.id = $1 AND br.slug = $2`,
    [memberId, slug],
  );
  return rows[0] && isManagerRole(rows[0].role) ? rows[0].id : memberId;
}

/**
 * Новый пароль — у основной записи аккаунта (общий для всех бизнесов).
 * Выкидывает все устройства во всех бизнесах аккаунта, включая ещё живые access-токены.
 */
export async function changePassword(accountId: number, currentPassword: string, newPassword: string) {
  if (newPassword === currentPassword) {
    throw new HttpError(400, 'Новый пароль должен отличаться от текущего', 'VALIDATION', 'newPassword');
  }
  const { rows } = await query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [accountId]);
  if (!rows[0] || !(await passwordMatches(rows[0].password_hash, currentPassword))) {
    throw new HttpError(400, 'Текущий пароль неверен', 'VALIDATION', 'currentPassword');
  }
  const hash = await hashPassword(newPassword);
  await query('UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2', [hash, accountId]);
  await endAccountSessions(accountId, 'password');
}

/** Что знает о себе вошедший: роль, права, модули, бизнесы для переключателя */
export async function userPayload(u: AuthUser) {
  return isoDates({
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    role: u.role,
    permissions: u.permissions,
    /** Владелец сам работает за кассой */
    ownerWorks: u.ownerWorks,
    discountLimitPct: u.discountLimitPct,
    writeoffLimit: u.role === 'owner' || u.role === 'superadmin' ? null : u.writeoffLimit,
    businessId: u.businessId,
    businessName: u.businessName,
    mustChangePassword: u.mustChangePassword,
    modules: u.modules,
    industry: u.industry,
    onboardingDone: u.onboardingDone,
    // Автовыход при простое — только сотрудникам; у владельца свой телефон
    idleLogoutMin: u.role === 'owner' || u.role === 'superadmin' ? 0 : u.idleLogoutMin,
    // Подписка: баннер пробного периода и режим «только просмотр»
    subscription: u.subscription,
    // Все бизнесы этого входа — для переключателя в шапке
    businesses: u.role === 'superadmin' ? [] : await accountBusinesses(u.id),
  });
}
