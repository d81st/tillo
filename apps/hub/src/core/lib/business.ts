import type { Db } from './db.js';

/** Кто завёл бизнес: администратор системы, сам владелец при регистрации или владелец из другого своего бизнеса */
export type SignupSource = 'platform' | 'self' | 'owner' | 'demo';

/**
 * Новый бизнес с настройками и пробным периодом из настроек платформы.
 * Вызывать в системном режиме внутри транзакции: бизнеса ещё нет, контекста у него быть не может.
 */
export async function insertBusiness(
  db: Db,
  b: { name: string; industry: string; source: SignupSource; phone?: string },
): Promise<number> {
  const c = await db.query<{ id: number }>(
    `INSERT INTO businesses (name, signup_source, contact_phone, trial_until)
     VALUES ($1, $2, $3, now() + make_interval(days => COALESCE((SELECT trial_days FROM platform_settings WHERE id = 1), 14)))
     RETURNING id`,
    [b.name, b.source, b.phone ?? ''],
  );
  const businessId = c.rows[0].id;
  await db.query('INSERT INTO business_settings (id, business_id, name, industry) VALUES ($1, $1, $2, $3)', [businessId, b.name, b.industry]);
  return businessId;
}
