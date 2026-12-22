import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import { HallError } from './errors.js';

/**
 * Бронь компьютеров: замена тетради администратора. Бронь — это «компьютер N, с такого-то часа по такой-то, для такого-то гостя».
 * Зона — это несколько броней сразу: касса сама выбирает свободные компьютеры зоны. Деньги бронь не двигает: время продаётся, когда гость пришёл.
 */

export type BookingStatus = 'booked' | 'arrived' | 'cancelled' | 'noshow';

export interface BookingView {
  id: number;
  extId: string;
  pcId: number;
  pcName: string;
  zone: string;
  guestId: number | null;
  guestName: string;
  phone: string;
  from: number;
  to: number;
  status: BookingStatus;
  note: string;
  createdBy: string;
}

/** Правила брони: настраивает администратор */
export interface BookingRules {
  /** За сколько минут до начала свободный компьютер показывает «Забронирован» и не пускает чужих */
  holdBeforeMin: number;
  /** Сколько минут после начала ждём гостя; не пришёл — бронь снимается, компьютер свободен */
  noShowMin: number;
}

export const DEFAULT_BOOKING_RULES: BookingRules = { holdBeforeMin: 30, noShowMin: 15 };

const MIN = 60_000;
const MIN_LEN = 15 * MIN;
const MAX_LEN = 12 * 60 * MIN;
const MAX_AHEAD = 30 * 24 * 60 * MIN;

interface Row extends Record<string, unknown> {
  id: number;
  ext_id: string;
  pc_id: number;
  pc_name: string;
  zone: string;
  guest_id: number | null;
  guest_name: string;
  phone: string;
  from_ms: number;
  to_ms: number;
  status: BookingStatus;
  note: string;
  created_by: string;
}

const SELECT = `SELECT b.id, b.ext_id, b.pc_id, p.name AS pc_name, p.zone, b.guest_id, b.guest_name, b.phone, b.from_ms, b.to_ms, b.status, b.note, b.created_by
  FROM bookings b JOIN pcs p ON p.id = b.pc_id`;

const view = (r: Row): BookingView => ({
  id: r.id, extId: r.ext_id, pcId: r.pc_id, pcName: r.pc_name, zone: r.zone, guestId: r.guest_id, guestName: r.guest_name, phone: r.phone,
  from: r.from_ms, to: r.to_ms, status: r.status, note: r.note, createdBy: r.created_by,
});

export class Bookings {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly rules: () => BookingRules,
    private readonly tzOffsetMin = 300,
  ) {}

  /** Занят ли компьютер другой бронью в этот отрезок */
  private busy(pcId: number, from: number, to: number, exceptId = 0): Row | undefined {
    return this.db.get<Row>(`${SELECT} WHERE b.pc_id = ? AND b.status = 'booked' AND b.id <> ? AND b.from_ms < ? AND b.to_ms > ?`, pcId, exceptId, to, from);
  }

  /**
   * Забронировать. pcIds — конкретные компьютеры; либо zone + count — касса сама возьмёт свободные компьютеры зоны.
   * Всё или ничего: если хоть на один компьютер бронь не встаёт, не создаётся ничего.
   */
  create(i: { pcIds?: number[]; zone?: string; count?: number; from: number; to: number; guestId?: number | null; guestName: string; phone?: string; note?: string; operator: string }): BookingView[] {
    const now = this.now();
    if (!Number.isInteger(i.from) || !Number.isInteger(i.to)) throw new HallError('VALIDATION', 'Укажите время брони');
    if (i.from < now - 5 * MIN) throw new HallError('VALIDATION', 'Начало брони уже прошло');
    if (i.from > now + MAX_AHEAD) throw new HallError('VALIDATION', 'Бронь — не дальше чем на 30 дней вперёд');
    if (i.to - i.from < MIN_LEN) throw new HallError('VALIDATION', 'Бронь — не короче 15 минут');
    if (i.to - i.from > MAX_LEN) throw new HallError('VALIDATION', 'Бронь — не длиннее 12 часов');
    const name = i.guestName.trim().slice(0, 80);
    if (!name) throw new HallError('VALIDATION', 'Укажите, на кого бронь');
    let pcs: Array<{ id: number; name: string }>;
    if (i.pcIds?.length) {
      pcs = [...new Set(i.pcIds)].map((id) => this.db.get<{ id: number; name: string }>('SELECT id, name FROM pcs WHERE id = ? AND removed_at IS NULL', id) ?? (() => { throw new HallError('NOT_FOUND', 'Компьютер не найден'); })());
      for (const p of pcs) {
        const other = this.busy(p.id, i.from, i.to);
        if (other) throw new HallError('BOOKED', `«${p.name}» уже забронирован ${hhmm(other.from_ms, this.tzOffsetMin)}–${hhmm(other.to_ms, this.tzOffsetMin)} на «${other.guest_name}»`);
      }
    } else {
      const count = i.count ?? 0;
      if (!Number.isInteger(count) || count < 1 || count > 40) throw new HallError('VALIDATION', 'Сколько компьютеров — от 1 до 40');
      const all = this.db.all<{ id: number; name: string }>('SELECT id, name FROM pcs WHERE removed_at IS NULL AND zone = ? AND service = 0 ORDER BY sort, id', i.zone ?? '');
      pcs = all.filter((p) => !this.busy(p.id, i.from, i.to)).slice(0, count);
      if (pcs.length < count) throw new HallError('NO_PCS', `В зоне «${i.zone || 'без зоны'}» на это время свободно ${pcs.length} из ${count} нужных компьютеров`);
    }
    const out: number[] = [];
    this.db.tx(() => {
      for (const p of pcs) {
        out.push(
          this.db.run(
            `INSERT INTO bookings (ext_id, pc_id, guest_id, guest_name, phone, from_ms, to_ms, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            randomUUID(), p.id, i.guestId ?? null, name, (i.phone ?? '').replace(/[^\d+]/g, '').slice(0, 20), i.from, i.to, (i.note ?? '').trim().slice(0, 200), i.operator, now,
          ).id,
        );
      }
    });
    return out.map((id) => this.get(id));
  }

  get(id: number): BookingView {
    const r = this.db.get<Row>(`${SELECT} WHERE b.id = ?`, id);
    if (!r) throw new HallError('NOT_FOUND', 'Бронь не найдена');
    return view(r);
  }

  /** Брони, пересекающиеся с отрезком [from, to]; снятые и неявки — тоже (в календаре они приглушены) */
  list(from: number, to: number, all = true): BookingView[] {
    return this.db
      .all<Row>(`${SELECT} WHERE b.from_ms < ? AND b.to_ms > ? ${all ? '' : "AND b.status = 'booked'"} ORDER BY p.sort, p.id, b.from_ms`, to, from)
      .map(view);
  }

  /** Снять бронь (гость отказался); пришедшая не снимается */
  cancel(id: number): BookingView {
    const b = this.get(id);
    if (b.status !== 'booked') throw new HallError('BOOKING_CLOSED', 'Бронь уже закрыта');
    this.db.run(`UPDATE bookings SET status = 'cancelled', closed_at = ? WHERE id = ?`, this.now(), id);
    return this.get(id);
  }

  /** Гость пришёл: бронь закрывается, дальше — обычная сессия */
  arrive(id: number): void {
    this.db.run(`UPDATE bookings SET status = 'arrived', closed_at = ? WHERE id = ? AND status = 'booked'`, this.now(), id);
  }

  /** Бронь, которая сейчас держит компьютер: до начала не больше holdBeforeMin минут (или уже началась и гостя ещё ждут) */
  holdFor(pcId: number): BookingView | null {
    const now = this.now();
    const r = this.db.get<Row>(
      `${SELECT} WHERE b.pc_id = ? AND b.status = 'booked' AND b.from_ms <= ? AND b.to_ms > ? ORDER BY b.from_ms LIMIT 1`,
      pcId, now + this.rules().holdBeforeMin * MIN, now,
    );
    return r ? view(r) : null;
  }

  /** Ближайшая бронь компьютера — для подсказки кассиру: «забронирован с 20:00, не продавайте дольше» */
  nextFor(pcId: number): BookingView | null {
    const r = this.db.get<Row>(`${SELECT} WHERE b.pc_id = ? AND b.status = 'booked' AND b.to_ms > ? ORDER BY b.from_ms LIMIT 1`, pcId, this.now());
    return r ? view(r) : null;
  }

  /**
   * Гость не пришёл: ждали noShowMin минут от начала — бронь снимается. За компьютером ещё играет другой — виноват не гость:
   * ждём, пока освободится, и столько же минут после. Время брони вышло — снимается в любом случае.
   * Возвращает компьютеры, чьё состояние изменилось
   */
  expireNoShows(): number[] {
    const now = this.now();
    const limit = now - this.rules().noShowMin * MIN;
    const due = this.db.all<{ id: number; pc_id: number }>(
      `SELECT id, pc_id FROM bookings b WHERE status = 'booked' AND from_ms <= ? AND (to_ms <= ? OR NOT EXISTS (
         SELECT 1 FROM sessions s WHERE s.pc_id = b.pc_id AND (s.status IN ('starting', 'active', 'paused') OR (s.status = 'done' AND s.ended_at > ?))))`,
      limit, now, limit,
    );
    for (const d of due) this.db.run(`UPDATE bookings SET status = 'noshow', closed_at = ? WHERE id = ?`, this.now(), d.id);
    return [...new Set(due.map((d) => d.pc_id))];
  }

  /** Компьютеры, у которых брони скоро начнутся или идут: кассе нужно следить, когда их экрану пора показать «Забронирован» */
  watched(): number[] {
    const now = this.now();
    return this.db
      .all<{ pc_id: number }>(`SELECT DISTINCT pc_id FROM bookings WHERE status = 'booked' AND from_ms <= ? AND to_ms > ?`, now + this.rules().holdBeforeMin * MIN + 2 * 60 * MIN, now)
      .map((r) => r.pc_id);
  }
}

/** «20:00» по часам клуба */
function hhmm(ms: number, tzOffsetMin: number): string {
  const d = new Date(ms + tzOffsetMin * MIN);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
