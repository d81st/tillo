import { createHash, randomBytes, randomInt } from 'node:crypto';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../lib/audit.js';
import { changed } from '../live/index.js';
import { isManagerRole } from '../lib/account.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { DeviceRef, DeviceView } from './devices.types.js';

/**
 * Устройства кассы: планшет или компьютер подключают к бизнесу 6-значным кодом из CRM (действует 15 минут).
 * Устройство получает свой ключ (в базе — только хеш); вход сотрудника на нём привязан к устройству.
 * Владелец может включить правило «сотрудники смены входят только с касс клуба».
 */

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const CODE_MINUTES = 15;

function view(r: Record<string, unknown>): DeviceView {
  const revoked = !!r.revoked_at;
  return {
    id: r.id as number,
    name: r.name as string,
    status: revoked ? 'revoked' : r.token_hash ? 'active' : 'waiting',
    pairExpires: (r.pair_code_hash ? (r.pair_expires as Date) : null) ?? null,
    pairedAt: (r.paired_at as Date | null) ?? null,
    lastSeenAt: (r.last_seen_at as Date | null) ?? null,
    lastUser: (r.last_user as string | null) ?? null,
    userAgent: (r.user_agent as string) ?? '',
    createdAt: r.created_at as Date,
  };
}

const SELECT = `
  SELECT d.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS last_user
  FROM cash_devices d LEFT JOIN users u ON u.id = d.last_user_id`;

export async function listDevices() {
  const [devices, policy] = await Promise.all([
    query(`${SELECT} ORDER BY (d.revoked_at IS NOT NULL), d.created_at DESC`),
    query<{ devices_only: boolean }>('SELECT devices_only FROM business_settings WHERE business_id = app_business_id()'),
  ]);
  return { devicesOnly: policy.rows[0]?.devices_only ?? false, devices: devices.rows.map(view) };
}

/** Новый код подключения: 6 цифр, уникален среди действующих кодов всей системы */
async function issueCode(id: number): Promise<{ code: string; expiresAt: Date }> {
  for (let i = 0; i < 8; i++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000);
    try {
      const r = await query('UPDATE cash_devices SET pair_code_hash = $1, pair_expires = $2 WHERE id = $3', [hash(code), expiresAt, id]);
      if (!r.rowCount) throw new HttpError(404, 'Устройство не найдено');
      return { code, expiresAt };
    } catch (err) {
      if ((err as { code?: string }).code !== '23505') throw err;
    }
  }
  throw new HttpError(503, 'Не удалось выдать код — попробуйте ещё раз', 'CODE_BUSY');
}

export async function createDevice(name: string, user: AuthUser) {
  const { rows } = await query<{ id: number }>('INSERT INTO cash_devices (name, created_by) VALUES ($1, $2) RETURNING id', [name, user.id]);
  const code = await issueCode(rows[0].id);
  await audit(pool, user.id, 'device.create', 'device', rows[0].id, null, { name });
  return { id: rows[0].id, ...code };
}

/** Новый код: подключить заново (сменили планшет, сбросили браузер) — прежний ключ устройства перестаёт действовать */
export async function newCode(id: number, user: AuthUser) {
  const code = await issueCode(id);
  await audit(pool, user.id, 'device.code', 'device', id);
  return { id, ...code };
}

export async function renameDevice(id: number, name: string, user: AuthUser) {
  const r = await query('UPDATE cash_devices SET name = $1 WHERE id = $2', [name, id]);
  if (!r.rowCount) throw new HttpError(404, 'Устройство не найдено');
  await audit(pool, user.id, 'device.rename', 'device', id, null, { name });
  return listDevices();
}

/** Отключить: ключ и код больше не действуют, входы с устройства закрываются */
export async function revokeDevice(id: number, user: AuthUser) {
  const r = await query('UPDATE cash_devices SET revoked_at = now(), token_hash = NULL, pair_code_hash = NULL WHERE id = $1 AND revoked_at IS NULL', [id]);
  if (!r.rowCount) throw new HttpError(404, 'Устройство не найдено или уже отключено');
  await query(`UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'device') WHERE device_id = $1 AND revoked_at IS NULL`, [id]);
  await audit(pool, user.id, 'device.revoke', 'device', id);
  return listDevices();
}

/**
 * «Сотрудники смены входят только с касс клуба». При включении входы сотрудников смены
 * с личных телефонов и компьютеров закрываются сразу.
 */
export async function setPolicy(devicesOnly: boolean, user: AuthUser) {
  await query('UPDATE business_settings SET devices_only = $1 WHERE business_id = app_business_id()', [devicesOnly]);
  if (devicesOnly) {
    const staff = `SELECT id FROM users WHERE business_id = app_business_id() AND role NOT IN ('owner', 'admin', 'superadmin')`;
    await query(
      `UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'device_policy')
       WHERE revoked_at IS NULL AND device_id IS NULL AND user_id IN (${staff})`,
    );
    // Их текущие access-токены тоже перестают действовать — вход с касс обновится сам
    await query(`UPDATE users SET session_epoch = session_epoch + 1 WHERE account_id IS NULL AND id IN (${staff})`);
  }
  await audit(pool, user.id, 'device.policy', 'business', user.businessId, null, { devicesOnly });
  return listDevices();
}

/* ---------- Системный режим (вход ещё не знает бизнес): вызывается из входа и экрана подключения ---------- */

/** Планшет ввёл код: выдаём ему ключ. Код одноразовый */
export async function claimCode(code: string, userAgent: string) {
  const token = randomBytes(32).toString('base64url');
  const { rows } = await query<{ id: number; name: string; business_id: number; business_name: string }>(
    `UPDATE cash_devices d SET token_hash = $2, pair_code_hash = NULL, pair_expires = NULL, paired_at = now(), revoked_at = NULL,
            user_agent = $3, last_seen_at = now()
     FROM businesses b
     WHERE b.id = d.business_id AND d.pair_code_hash = $1 AND d.pair_expires > now() AND b.status <> 'blocked'
     RETURNING d.id, d.name, d.business_id, b.name AS business_name`,
    [hash(code), hash(token), userAgent.slice(0, 300)],
  );
  if (!rows[0]) throw new HttpError(400, 'Код не подошёл или устарел — попросите в CRM новый', 'BAD_CODE', 'code');
  // Планшет вводит код без входа сотрудника — бизнес указываем явно: открытые «Настройки → Устройства» увидят подключение
  changed('devices', rows[0].business_id);
  return { token, device: { id: rows[0].id, name: rows[0].name, businessName: rows[0].business_name } };
}

/** Действующее устройство по его ключу */
export async function resolveDevice(token: string | null | undefined): Promise<DeviceRef | null> {
  if (!token || token.length > 100) return null;
  const { rows } = await query<{ id: number; business_id: number; name: string }>(
    'SELECT id, business_id, name FROM cash_devices WHERE token_hash = $1 AND revoked_at IS NULL',
    [hash(token)],
  );
  return rows[0] ? { id: rows[0].id, businessId: rows[0].business_id, name: rows[0].name } : null;
}

export async function deviceById(id: number): Promise<DeviceRef | null> {
  const { rows } = await query<{ id: number; business_id: number; name: string }>('SELECT id, business_id, name FROM cash_devices WHERE id = $1 AND revoked_at IS NULL AND token_hash IS NOT NULL', [id]);
  return rows[0] ? { id: rows[0].id, businessId: rows[0].business_id, name: rows[0].name } : null;
}

/** Экран входа на кассе: кто работает в этом бизнесе — плитки с именами вместо ввода логина */
export async function deviceInfo(device: DeviceRef) {
  const [biz, staff] = await Promise.all([
    query<{ name: string }>('SELECT name FROM businesses WHERE id = $1', [device.businessId]),
    query<{ username: string; full_name: string; role: string }>(
      `SELECT COALESCE(a.username, u.username) AS username, u.full_name, u.role
       FROM users u LEFT JOIN users a ON a.id = u.account_id
       WHERE u.business_id = $1 AND u.is_active AND u.role <> 'superadmin'
       ORDER BY CASE u.role WHEN 'operator' THEN 0 WHEN 'admin' THEN 1 WHEN 'owner' THEN 3 ELSE 2 END, u.full_name, u.username`,
      [device.businessId],
    ),
  ]);
  return {
    device: { id: device.id, name: device.name, businessName: biz.rows[0]?.name ?? '' },
    staff: staff.rows.map((r) => ({ username: r.username, name: r.full_name || r.username, role: r.role })),
  };
}

/** Вход на кассе — в её бизнес: запись этого аккаунта в бизнесе устройства */
export async function memberOnDevice(memberId: number, device: DeviceRef): Promise<number> {
  const { rows } = await query<{ id: number }>(
    `SELECT u.id FROM users u
     WHERE COALESCE(u.account_id, u.id) = (SELECT COALESCE(account_id, id) FROM users WHERE id = $1)
       AND u.business_id = $2 AND u.is_active`,
    [memberId, device.businessId],
  );
  if (!rows[0]) throw new HttpError(403, 'Это касса другого бизнеса — здесь вы не работаете', 'DEVICE_OTHER_BUSINESS');
  return rows[0].id;
}

/** Правило «только с касс»: сотруднику смены без устройства вход закрыт */
export async function assertDevicePolicy(memberId: number, device: DeviceRef | null): Promise<void> {
  if (device) return;
  const { rows } = await query<{ role: string; devices_only: boolean | null }>(
    `SELECT u.role, bs.devices_only FROM users u LEFT JOIN business_settings bs ON bs.business_id = u.business_id WHERE u.id = $1`,
    [memberId],
  );
  const r = rows[0];
  if (r?.devices_only && r.role !== 'superadmin' && !isManagerRole(r.role)) {
    throw new HttpError(403, 'Вход для сотрудников смены — только с касс клуба. Попросите администратора подключить это устройство.', 'DEVICE_REQUIRED');
  }
}

export async function touchDevice(device: DeviceRef, userId: number) {
  await query('UPDATE cash_devices SET last_seen_at = now(), last_user_id = $1 WHERE id = $2', [userId, device.id]);
  // Вход идёт без вошедшего сотрудника — бизнес явно: «последний вход» и «на связи» в настройках обновятся сами
  changed('devices', device.businessId);
}
