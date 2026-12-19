import { query, asSystem } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { verifyCredentials } from '../../core/auth/index.js';
import type { AppRef } from './pchall.types.js';

/**
 * Вход в кассу ПК-зала логином Tillo. Касса спрашивает сайт, подходит ли пароль, и сама хранит только свою
 * проверочную запись — дальше этот сотрудник входит и без интернета. Список сотрудников (кто может работать
 * в кассе, с какой ролью и не сменил ли пароль) касса забирает отсюда же: отключённого или сменившего пароль
 * она перестаёт пускать до следующего входа через сайт. Хеши паролей сайта касса не получает.
 */

/** Кто работает в кассе зала: владелец и администратор — администраторы кассы, кассир — кассир */
const HALL_ROLE: Record<string, 'admin' | 'operator'> = { owner: 'admin', admin: 'admin', operator: 'operator' };

export interface HallStaffView {
  userId: number;
  login: string;
  name: string;
  role: 'admin' | 'operator';
  /** Меняется при смене пароля, роли или отключении: касса тогда забывает сохранённый вход */
  version: string;
}

interface MemberRow {
  id: number;
  login: string;
  name: string;
  role: string;
  version: string;
}

// Пароль — у основной записи аккаунта (p), роль и доступ — у записи в этом бизнесе (u)
const MEMBERS_SQL = `
  SELECT u.id, p.username AS login, COALESCE(NULLIF(u.full_name, ''), NULLIF(p.full_name, ''), p.username) AS name, u.role,
         md5(concat_ws(':', p.password_hash, p.session_epoch, u.role, u.is_active)) AS version
  FROM users u JOIN users p ON p.id = COALESCE(u.account_id, u.id)
  WHERE u.business_id = $1 AND u.is_active AND u.role = ANY($2::text[])`;

const view = (r: MemberRow): HallStaffView => ({ userId: r.id, login: r.login, name: r.name, role: HALL_ROLE[r.role], version: r.version });

/** Сотрудники бизнеса, которые могут работать в кассе зала */
export async function appStaff(app: AppRef): Promise<{ staff: HallStaffView[] }> {
  const { rows } = await asSystem(() => query<MemberRow>(`${MEMBERS_SQL} ORDER BY u.id`, [app.businessId, Object.keys(HALL_ROLE)]));
  return { staff: rows.map(view) };
}

/** Отпечаток списка: касса забирает список, только когда он изменился */
export async function staffHash(app: AppRef): Promise<string> {
  const { staff } = await appStaff(app);
  return staff.map((s) => `${s.userId}:${s.version}:${s.name}`).join('|') || 'none';
}

/**
 * Проверка логина и пароля Tillo для кассы. Неверный пароль считается так же, как при входе на сайт
 * (после 5 подряд — блокировка на 15 минут). Сотрудник другого бизнеса или повар/официант — не пускается.
 */
export async function appStaffLogin(app: AppRef, login: string, password: string): Promise<HallStaffView> {
  return asSystem(async () => {
    const memberId = await verifyCredentials(login, password);
    const acc = await query<{ account: number }>('SELECT COALESCE(account_id, id) AS account FROM users WHERE id = $1', [memberId]);
    const { rows } = await query<MemberRow>(`${MEMBERS_SQL} AND COALESCE(u.account_id, u.id) = $3`, [app.businessId, Object.keys(HALL_ROLE), acc.rows[0]?.account ?? memberId]);
    if (!rows[0]) throw new HttpError(403, 'У этого логина нет доступа к кассе клуба: нужен владелец, администратор или кассир этого бизнеса', 'NOT_HALL_STAFF');
    return view(rows[0]);
  });
}
