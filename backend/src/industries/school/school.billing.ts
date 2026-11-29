import type { Db } from '../../core/lib/db.js';

/**
 * Начисления за обучение. Цена — за месяц; кто пришёл или ушёл посреди месяца, платит за долю занятий,
 * которые застал: 12 занятий в месяце, пришёл к 9-му — 4/12 цены. Сумма округляется до 100 сум.
 * Даты — строки «YYYY-MM-DD» в часовом поясе бизнеса; дни недели: 0 — понедельник … 6 — воскресенье.
 */

const DAY = 86_400_000;

const toUtc = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);

/** День недели даты: 0 — понедельник … 6 — воскресенье */
export const weekday = (d: string) => (new Date(toUtc(d)).getUTCDay() + 6) % 7;

/** Первое и последнее число месяца даты */
export function monthBounds(d: string): { first: string; last: string } {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  return { first: `${d.slice(0, 7)}-01`, last: fromUtc(Date.UTC(y, m, 0)) };
}

/** Первое число следующего месяца */
export function nextMonth(first: string): string {
  const y = Number(first.slice(0, 4));
  const m = Number(first.slice(5, 7));
  return fromUtc(Date.UTC(y, m, 1));
}

/** Даты занятий группы с from по to включительно */
export function lessonDates(days: readonly number[], from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = toUtc(from), end = toUtc(to); t <= end; t += DAY) {
    const d = fromUtc(t);
    if (days.includes(weekday(d))) out.push(d);
  }
  return out;
}

export interface ChargeCalc {
  amount: number;
  lessons: number;
  totalLessons: number;
}

/**
 * Начисление записи за месяц. null — в этом месяце ученик не застал ни одного занятия (начислять нечего).
 * Занятия месяца считаются с даты начала группы: группа стартовала 15-го — в месяце её занятия с 15-го.
 */
export function monthCharge(
  price: number,
  group: { days: readonly number[]; startedOn: string },
  enr: { joinedOn: string; leftOn: string | null },
  monthFirst: string,
): ChargeCalc | null {
  const { first, last } = monthBounds(monthFirst);
  const from = group.startedOn > first ? group.startedOn : first;
  const all = from <= last ? lessonDates(group.days, from, last) : [];
  const caught = all.filter((d) => d >= enr.joinedOn && (enr.leftOn === null || d <= enr.leftOn));
  if (!caught.length) return null;
  const amount = caught.length === all.length ? price : Math.round((price * caught.length) / all.length / 100) * 100;
  return { amount, lessons: caught.length, totalLessons: all.length };
}

/** Месяцы (первые числа) с месяца from по месяц to включительно */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = monthBounds(from).first, end = monthBounds(to).first; m <= end; m = nextMonth(m)) out.push(m);
  return out;
}

interface EnrollmentRow {
  id: number;
  monthly_price: string;
  joined_on: string;
  left_on: string | null;
  days: number[];
  started_on: string;
}

/**
 * Довести начисления до текущего месяца включительно: по каждой записи — строка на каждый месяц, где ученик
 * застал занятия. Уже записанное не трогается (ON CONFLICT), поэтому вызов безопасно повторять.
 * enrollmentIds — только эти записи (после записи, ухода); без него — все записи бизнеса.
 */
export async function accrue(db: Db, today: string, enrollmentIds?: number[]): Promise<void> {
  const { rows } = await db.query<EnrollmentRow>(
    `SELECT e.id, e.monthly_price, e.joined_on::text, e.left_on::text, g.days, g.started_on::text
     FROM school_enrollments e JOIN school_groups g ON g.id = e.group_id
     WHERE ($1::int[] IS NULL OR e.id = ANY($1))
       AND e.joined_on <= $2::date
       -- Ушедших давно не пересматриваем: их начисления уже записаны
       AND (e.left_on IS NULL OR e.left_on >= date_trunc('month', $2::date) - interval '1 month'
            OR $1::int[] IS NOT NULL)`,
    [enrollmentIds ?? null, today],
  );
  const values: Array<string | number> = [];
  const tuples: string[] = [];
  for (const e of rows) {
    const until = e.left_on && e.left_on < today ? e.left_on : today;
    for (const month of monthsBetween(e.joined_on, until)) {
      const c = monthCharge(Number(e.monthly_price), { days: e.days, startedOn: e.started_on }, { joinedOn: e.joined_on, leftOn: e.left_on }, month);
      if (!c) continue;
      const i = values.length;
      tuples.push(`($${i + 1}::int, $${i + 2}::date, $${i + 3}::bigint, $${i + 4}::int, $${i + 5}::int)`);
      values.push(e.id, month, c.amount, c.lessons, c.totalLessons);
    }
  }
  // Пачками: у центра с сотнями учеников за год набегают тысячи строк
  for (let k = 0; k < tuples.length; k += 400) {
    const part = tuples.slice(k, k + 400);
    const params = values.slice(k * 5, (k + part.length) * 5);
    const renumbered = part.map((_, j) => `($${j * 5 + 1}::int, $${j * 5 + 2}::date, $${j * 5 + 3}::bigint, $${j * 5 + 4}::int, $${j * 5 + 5}::int)`);
    await db.query(
      `INSERT INTO school_charges (enrollment_id, month, amount, lessons, total_lessons)
       VALUES ${renumbered.join(', ')}
       ON CONFLICT (enrollment_id, month) DO NOTHING`,
      params,
    );
  }
}

/**
 * Пересчитать начисления записи после ухода или правки цены: не изменённые вручную месяцы — заново,
 * месяцы после ухода — удалить. Вызывается внутри транзакции изменения.
 */
export async function recalcEnrollment(db: Db, enrollmentId: number, today: string): Promise<void> {
  const { rows } = await db.query<EnrollmentRow>(
    `SELECT e.id, e.monthly_price, e.joined_on::text, e.left_on::text, g.days, g.started_on::text
     FROM school_enrollments e JOIN school_groups g ON g.id = e.group_id WHERE e.id = $1`,
    [enrollmentId],
  );
  const e = rows[0];
  if (!e) return;
  const charges = await db.query<{ id: number; month: string; manual: boolean }>(
    'SELECT id, month::text, manual FROM school_charges WHERE enrollment_id = $1',
    [enrollmentId],
  );
  for (const ch of charges.rows) {
    if (ch.manual) continue;
    const c = monthCharge(Number(e.monthly_price), { days: e.days, startedOn: e.started_on }, { joinedOn: e.joined_on, leftOn: e.left_on }, ch.month);
    if (!c) await db.query('DELETE FROM school_charges WHERE id = $1', [ch.id]);
    else await db.query('UPDATE school_charges SET amount = $2, lessons = $3, total_lessons = $4 WHERE id = $1', [ch.id, c.amount, c.lessons, c.totalLessons]);
  }
  await accrue(db, today, [enrollmentId]);
}
