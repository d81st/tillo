
import { HttpError } from '../../middleware/errors.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { freeSlots } from './salon.slots.js';
import { durationOf, isOverlap, loadServices, replaceItems } from './salon.visits.model.js';

/* ============================== Запись клиентом (Telegram) ============================== */

/**
 * Клиент записывается сам через бота. Вызывается в контексте салона.
 * Время перепроверяется: слот должен быть свободен по графику и записям; «любой мастер» — первый свободный.
 */
/** Сколько будущих записей может держать один Telegram-чат в салоне */
export const MAX_ONLINE_AHEAD = 3;

export async function bookOnline(opts: {
  serviceId: number;
  masterId: number | null;
  date: string;
  time: string;
  phone: string;
  name: string;
  chatId: number | string;
}): Promise<{ id: number; masterName: string; startsAt: Date; serviceName: string; price: number; durationMin: number }> {
  return withTx(async (client) => {
    // Один чат не может занять всё расписание салона: не больше 3 записей впереди
    const ahead = await client.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM visits WHERE tg_chat_id = $1 AND status = 'booked' AND starts_at > now()`,
      [opts.chatId],
    );
    if (ahead.rows[0].n >= MAX_ONLINE_AHEAD) {
      throw new HttpError(409, `У вас уже ${MAX_ONLINE_AHEAD} записи впереди. Новую можно сделать после визита или отменив одну из них в «📅 Мои записи».`, 'TOO_MANY');
    }
    const services = await loadServices(client, [opts.serviceId]);
    const dur = durationOf(services);
    const slots = await freeSlots(client, { date: opts.date, durationMin: dur, masterId: opts.masterId ?? undefined });
    const slot = slots.find((s) => s.time === opts.time);
    if (!slot) throw new HttpError(409, 'Это время уже заняли. Выберите другое.', 'BUSY');
    const masterId = opts.masterId ?? slot.masterIds[0];
    const startsAt = new Date(slot.startsAt);
    const customerId = await resolveCustomer(client, { phone: opts.phone, customerName: opts.name || 'Клиент из Telegram' }, false);
    try {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO visits (customer_id, customer_name, master_id, status, starts_at, ends_at, note, source, tg_chat_id)
         VALUES ($1, '', $2, 'booked', $3, $4, '', 'telegram', $5) RETURNING id`,
        [customerId, masterId, startsAt, new Date(startsAt.getTime() + dur * 60_000), opts.chatId],
      );
      await replaceItems(client, rows[0].id, services);
      await audit(client, null, 'visit.online_booking', 'visit', rows[0].id, null, { masterId, startsAt, serviceId: opts.serviceId });
      const m = await client.query<{ name: string }>(`SELECT COALESCE(NULLIF(full_name, ''), username) AS name FROM users WHERE id = $1`, [masterId]);
      return { id: rows[0].id, masterName: m.rows[0]?.name ?? '', startsAt, serviceName: services[0].name, price: services[0].price, durationMin: dur };
    } catch (err) {
      if (isOverlap(err)) throw new HttpError(409, 'Это время уже заняли. Выберите другое.', 'BUSY');
      throw err;
    }
  });
}

/** Клиент отменил запись в боте: только свою и только пока она впереди */
export async function cancelOnline(visitId: number, who: { chatId: number | string; phone: string }): Promise<boolean> {
  return withTx(async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `SELECT v.id FROM visits v LEFT JOIN customers c ON c.id = v.customer_id
       WHERE v.id = $1 AND v.status = 'booked' AND v.starts_at > now() AND (v.tg_chat_id = $2 OR c.phone = $3)
       FOR UPDATE OF v`,
      [visitId, who.chatId, who.phone],
    );
    if (!rows[0]) return false;
    await client.query(
      `UPDATE visits SET status = 'cancelled', cancel_reason = 'Клиент отменил в Telegram', updated_at = now() WHERE id = $1`,
      [visitId],
    );
    await audit(client, null, 'visit.online_cancel', 'visit', visitId);
    return true;
  });
}
