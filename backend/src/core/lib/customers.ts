import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import type { Db } from './db.js';
import { normalizePhone } from './phone.js';
import { groupShare, groupTrust } from './groups.js';
import { changed } from '../live/index.js';

export const customerRefSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customerName: z.string().trim().max(100).optional(),
  phone: z.string().max(30).optional(),
});
export type CustomerRef = z.infer<typeof customerRefSchema>;

/**
 * Найти клиента по id / телефону / имени или создать нового.
 * Поиск по телефону, затем по точному имени без телефона — чтобы не копились дубликаты.
 */
export async function resolveCustomer(db: Db, ref: CustomerRef, required = true): Promise<number | null> {
  if (ref.customerId) {
    const { rows } = await db.query('SELECT id FROM customers WHERE id = $1', [ref.customerId]);
    if (!rows[0]) throw new HttpError(400, 'Клиент не найден', 'VALIDATION', 'customerId');
    return ref.customerId;
  }
  const name = (ref.customerName ?? '').trim();
  const phone = normalizePhone(ref.phone);
  if (!name && !phone) {
    if (required) throw new HttpError(400, 'Укажите клиента', 'VALIDATION', 'customerName');
    return null;
  }
  if (phone) {
    const byPhone = await db.query<{ id: number }>('SELECT id FROM customers WHERE phone = $1 ORDER BY id LIMIT 1', [phone]);
    if (byPhone.rows[0]) return byPhone.rows[0].id;
  } else {
    const byName = await db.query<{ id: number }>(
      `SELECT id FROM customers WHERE LOWER(name) = LOWER($1) AND phone = '' ORDER BY id LIMIT 1`,
      [name],
    );
    if (byName.rows[0]) return byName.rows[0].id;
  }
  if (!name) throw new HttpError(400, 'Укажите имя клиента', 'VALIDATION', 'customerName');
  const g = phone ? await groupShare(db, 'customers') : null;
  const trust = g ? await groupTrust(g, phone) : null;
  const { rows } = await db.query<{ id: number }>(
    "INSERT INTO customers (name, phone, trust_status) VALUES ($1, $2, COALESCE($3, 'normal')) RETURNING id",
    [name, phone, trust],
  );
  // Новый клиент появился при оплате, записи или долге — «Клиенты» покажут его сразу
  changed('customers');
  return rows[0].id;
}
