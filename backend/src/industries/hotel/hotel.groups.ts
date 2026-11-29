import { HttpError } from '../../middleware/errors.js';
import { withTx, type Db } from '../../core/lib/db.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { writeStayNights } from './hotel.nights.js';

export async function assertRoomFree(db: Db, roomId: number, arrives: string, departs: string, exceptStayId?: number) {
  const clash = await db.query(
    `SELECT 1 FROM hotel_stays
     WHERE room_id = $1 AND status IN ('booked', 'in_house') AND id IS DISTINCT FROM $4
       AND arrives_on < $3::date AND departs_on > $2::date
     LIMIT 1`,
    [roomId, arrives, departs, exceptStayId ?? null],
  );
  if (clash.rowCount) throw new HttpError(409, 'Номер уже занят на эти даты', 'ROOM_BUSY', 'roomId');
}

/** Одна компания на несколько номеров: общие гость, телефон и даты. Заселение — сразу или бронь. */
export async function createGroupStay(input: {
  roomIds: number[];
  guestName: string;
  phone: string;
  arrivesOn: string;
  departsOn: string;
  checkIn: boolean;
  passport?: string;
  userId: number;
}): Promise<number[]> {
  const roomIds = [...new Set(input.roomIds)];
  if (roomIds.length < 2) throw new HttpError(400, 'Для группы выберите хотя бы два номера', 'VALIDATION', 'roomIds');
  if (input.departsOn <= input.arrivesOn) throw new HttpError(400, 'Дата выезда позже даты заезда', 'VALIDATION', 'departsOn');
  const today = todayInBusinessTz();
  if (input.checkIn && input.arrivesOn > today) throw new HttpError(400, 'Заселить можно не раньше дня заезда', 'VALIDATION', 'arrivesOn');
  return withTx(async (client) => {
    const customerId = input.phone.trim()
      ? await resolveCustomer(client, { phone: input.phone, customerName: input.guestName || 'Гость' }, false)
      : null;
    const status = input.checkIn ? 'in_house' : 'booked';
    const ids: number[] = [];
    for (const roomId of roomIds) {
      const room = await client.query<{ id: number; nightly_rate: number; weekend_rate: number | null; status: string }>(
        'SELECT id, nightly_rate, weekend_rate, status FROM hotel_rooms WHERE id = $1 AND is_active FOR UPDATE',
        [roomId],
      );
      const r = room.rows[0];
      if (!r) throw new HttpError(400, 'Номер не найден', 'VALIDATION', 'roomIds');
      if (r.status === 'closed') throw new HttpError(409, 'Номер закрыт', 'ROOM_CLOSED', 'roomIds');
      if (input.checkIn && r.status === 'occupied') throw new HttpError(409, 'В номере уже живут', 'ROOM_BUSY', 'roomIds');
      await assertRoomFree(client, roomId, input.arrivesOn, input.departsOn);
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO hotel_stays (room_id, customer_id, guest_name, phone, arrives_on, departs_on, nightly_rate, weekend_rate, status, note, passport, created_by, checked_in_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '', $10, $11, CASE WHEN $9 = 'in_house' THEN now() ELSE NULL END) RETURNING id`,
        [roomId, customerId, customerId ? '' : input.guestName, input.phone.trim(), input.arrivesOn, input.departsOn, r.nightly_rate, r.weekend_rate, status, input.passport ?? '', input.userId],
      );
      await writeStayNights(client, rows[0].id, input.arrivesOn, input.departsOn, r.nightly_rate, r.weekend_rate);
      if (input.checkIn) await client.query(`UPDATE hotel_rooms SET status = 'occupied' WHERE id = $1`, [roomId]);
      ids.push(rows[0].id);
    }
    return ids;
  });
}
