import bcrypt from 'bcryptjs';
import { asSystem } from '../../db/pool.js';
import { withTx } from '../../core/db.js';
import { auditBusiness } from '../../core/audit.js';
import { insertBusiness } from '../../core/business.js';
import { isolationEnforced } from '../../core/isolation.js';
import { normalizePhone } from '../../core/phone.js';
import { platformSettings } from '../../core/platform.js';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';
import type { SignupInput } from './signup.schema.js';
import type { SignupInfo } from './signup.types.js';

/** Потолок самостоятельных регистраций за сутки: поток ботов не должен завалить базу пустыми бизнесами */
const DAILY_LIMIT = 50;

export async function signupInfo(): Promise<SignupInfo> {
  const s = await platformSettings();
  return { open: s.signupOpen, trialDays: s.trialDays };
}

/**
 * Регистрация бизнеса самим владельцем: бизнес с пробным периодом и владелец со своим паролем.
 * Возвращает запись владельца — маршрут сразу выдаёт ей токены.
 */
export async function registerBusiness(b: SignupInput): Promise<number> {
  const settings = await platformSettings();
  if (!settings.signupOpen) throw new HttpError(403, 'Регистрация сейчас закрыта', 'SIGNUP_CLOSED');
  if (b.website) throw new HttpError(400, 'Не удалось зарегистрировать', 'VALIDATION');
  // Без изоляции на уровне базы новый бизнес видел бы данные других — не регистрируем
  if (config.isProd && !(await isolationEnforced())) {
    throw new HttpError(503, 'Регистрация временно недоступна', 'ISOLATION_OFF');
  }
  const phone = normalizePhone(b.phone);
  if (!phone) throw new HttpError(400, 'Укажите телефон', 'VALIDATION', 'phone');
  const hash = await bcrypt.hash(b.password, 10);
  return asSystem(() =>
    withTx(async (client) => {
      const day = await client.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM businesses WHERE signup_source = 'self' AND created_at > now() - interval '1 day'`,
      );
      if (day.rows[0].n >= DAILY_LIMIT) throw new HttpError(429, 'Сегодня слишком много регистраций. Попробуйте завтра.', 'SIGNUP_LIMIT');
      const dup = await client.query('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)', [b.username]);
      if (dup.rowCount) throw new HttpError(409, 'Такой логин уже занят — придумайте другой', 'DUPLICATE', 'username');
      // Отрасль владелец выбирает в окне первой настройки сразу после регистрации
      const businessId = await insertBusiness(client, { name: b.businessName, industry: 'game_club', source: 'self', phone });
      const o = await client.query<{ id: number }>(
        `INSERT INTO users (business_id, username, password_hash, full_name, role, discount_limit_pct)
         VALUES ($1, $2, $3, $4, 'owner', 100) RETURNING id`,
        [businessId, b.username, hash, b.fullName],
      );
      await auditBusiness(client, businessId, o.rows[0].id, 'signup.business_create', { name: b.businessName, owner: b.username, trialDays: settings.trialDays });
      return o.rows[0].id;
    }),
  );
}
