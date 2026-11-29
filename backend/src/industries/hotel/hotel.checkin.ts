import { HttpError } from '../../middleware/errors.js';
import { withTx, type Db } from '../../core/lib/db.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';

/** Заезд одного бронирования. Вызывать уже внутри транзакции и контекста клуба. */
export async function checkInStay(client: Db, stayId: number, opts: { guest?: boolean } = {}): Promise<void> {
  const stay = await client.query<{ status: string; room_id: number; arrives_on: string }>(
    'SELECT status, room_id, arrives_on::text FROM hotel_stays WHERE id = $1 FOR UPDATE',
    [stayId],
  );
  const s = stay.rows[0];
  if (!s) throw new HttpError(404, 'Проживание не найдено');
  if (s.status !== 'booked') throw new HttpError(409, 'Гость уже заселён или бронь закрыта', 'NOT_ACTIVE');
  const today = todayInBusinessTz();
  if (s.arrives_on > today) throw new HttpError(400, 'День заезда ещё не наступил', 'VALIDATION', 'arrivesOn');
  const room = await client.query<{ status: string }>('SELECT status FROM hotel_rooms WHERE id = $1 FOR UPDATE', [s.room_id]);
  const roomStatus = room.rows[0]?.status;
  if (roomStatus === 'occupied') throw new HttpError(409, 'В номере уже живут', 'ROOM_BUSY');
  if (roomStatus === 'closed') throw new HttpError(409, 'Номер закрыт', 'ROOM_CLOSED');
  // Гость из Telegram не должен заехать в неубранный номер: ресепшен сначала отмечает «Убрано»
  if (opts.guest && roomStatus === 'dirty') throw new HttpError(409, 'Номер ещё готовят. Подойдите на ресепшен', 'ROOM_DIRTY');
  await client.query(
    `UPDATE hotel_stays SET status = 'in_house', checked_in_at = now(), guest_confirmed_at = COALESCE(guest_confirmed_at, now()) WHERE id = $1`,
    [stayId],
  );
  await client.query(`UPDATE hotel_rooms SET status = 'occupied' WHERE id = $1`, [s.room_id]);
}

/** Заезд с ресепшена или кнопкой «Я на месте» в Telegram. */
export async function guestCheckIn(stayId: number, opts: { guest?: boolean } = {}): Promise<void> {
  await withTx((client) => checkInStay(client, stayId, opts));
}

/** Несколько броней одной компании заезжают вместе: либо все, либо ни одной. */
export async function guestCheckInMany(stayIds: number[]): Promise<void> {
  const ids = [...new Set(stayIds)];
  if (ids.length < 2) throw new HttpError(400, 'Для группы выберите хотя бы два номера', 'VALIDATION', 'stayIds');
  await withTx(async (client) => {
    for (const id of ids) await checkInStay(client, id);
  });
}
