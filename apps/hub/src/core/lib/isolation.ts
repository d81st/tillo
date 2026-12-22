import { hashPassword } from './password.js';
import { asSystem, query } from '../../db/pool.js';
import { config } from '../../config.js';

let enforced: Promise<boolean> | null = null;

/**
 * Изоляция клубов держится на RLS. Суперпользователь базы и роли с BYPASSRLS её обходят —
 * с такой ролью регистрировать второй клуб нельзя (в production).
 */
export function isolationEnforced(): Promise<boolean> {
  enforced ??= query<{ bypass: boolean }>(
    'SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user',
  )
    .then((r) => !r.rows[0]?.bypass)
    .catch(() => false);
  return enforced;
}

/** Создать администратора системы из SUPERADMIN_USERNAME / SUPERADMIN_PASSWORD, если его ещё нет */
export async function ensureSuperadmin(log = console.log): Promise<void> {
  const { superadminUsername: username, superadminPassword: password } = config;
  if (!username || !password) return;
  if (password.length < 8) {
    log('SUPERADMIN_PASSWORD короче 8 символов — администратор системы не создан');
    return;
  }
  await asSystem(async () => {
    const existing = await query("SELECT 1 FROM users WHERE role = 'superadmin'");
    if (existing.rowCount) return;
    const taken = await query('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1)', [username]);
    if (taken.rowCount) {
      log(`Логин «${username}» уже занят сотрудником клуба — администратор системы не создан`);
      return;
    }
    await query(
      `INSERT INTO users (business_id, username, password_hash, full_name, role)
       VALUES (NULL, $1, $2, 'Администратор системы', 'superadmin')`,
      [username, await hashPassword(password)],
    );
    log(`Администратор системы «${username}» создан`);
  });
}
