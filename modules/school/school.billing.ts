import { type Db } from '@hub/kit';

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
function nextMonth(first: string): string {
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
  accrued_to: string | null;
}

/**
 * Довести начисления до текущего месяца включительно: по каждой записи — строка на каждый месяц, где ученик
 * застал занятия. Уже записанное не трогается (ON CONFLICT), поэтому вызов безопасно повторять.
 * Разобранные прошлые месяцы помнит accrued_to: новое расписание группы их не касается, а показ денег не пересчитывает годы заново.
 * enrollmentIds — только эти записи (после записи, ухода); без него — все записи бизнеса.
 */
export async function accrue(db: Db, today: string, enrollmentIds?: number[]): Promise<void> {
  const { rows } = await db.query<EnrollmentRow>(
    `SELECT e.id, e.monthly_price, e.joined_on::text, e.left_on::text, g.days, g.started_on::text, e.accrued_to::text
     FROM school_enrollments e JOIN school_groups g ON g.id = e.group_id
     WHERE ($1::int[] IS NULL OR e.id = ANY($1))
       AND e.joined_on <= $2::date
       AND (e.accrued_to IS NULL OR (
         (e.left_on IS NULL OR e.left_on >= e.accrued_to)
         -- Ушедшему в этом месяце уже всё посчитано: новое расписание группы — не его
         AND (e.accrued_to < $3::date OR (e.left_on IS NULL AND NOT EXISTS (SELECT 1 FROM school_charges c WHERE c.enrollment_id = e.id AND c.month = $3::date)))))`,
    [enrollmentIds ?? null, today, monthBounds(today).first],
  );
  const values: Array<string | number> = [];
  const tuples: string[] = [];
  for (const e of rows) {
    const until = e.left_on && e.left_on < today ? e.left_on : today;
    for (const month of monthsBetween(e.accrued_to && e.accrued_to > e.joined_on ? e.accrued_to : e.joined_on, until)) {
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
       SELECT v.* FROM (VALUES ${renumbered.join(', ')}) AS v (id, month, amount, lessons, total)
       -- Ученика как раз отчисляют на другой кассе: ждём и начисляем только по месяц ухода
       JOIN school_enrollments e ON e.id = v.id WHERE e.left_on IS NULL OR e.left_on >= v.month FOR SHARE OF e
       ON CONFLICT (enrollment_id, month) DO NOTHING`,
      params,
    );
  }
  const month = monthBounds(today).first;
  const seen = rows.filter((e) => e.accrued_to !== month).map((e) => e.id);
  if (seen.length) await db.query('UPDATE school_enrollments SET accrued_to = $2 WHERE id = ANY($1) AND (accrued_to IS NULL OR accrued_to < $2)', [seen, month]);
}

/**
 * Ученик ушёл: месяцы после ухода — убрать, месяц ухода — по доле занятий. Прошлые месяцы остаются как были начислены:
 * цена и расписание с тех пор могли поменяться. Изменённое вручную не трогаем. Вызывается внутри транзакции ухода.
 */
export async function trimAfterLeave(db: Db, enrollmentId: number, today: string): Promise<void> {
  const { rows } = await db.query<EnrollmentRow>(
    `SELECT e.id, e.monthly_price, e.joined_on::text, e.left_on::text, g.days, g.started_on::text
     FROM school_enrollments e JOIN school_groups g ON g.id = e.group_id WHERE e.id = $1`,
    [enrollmentId],
  );
  const e = rows[0];
  if (!e?.left_on) return;
  const last = monthBounds(e.left_on).first;
  await db.query('DELETE FROM school_charges WHERE enrollment_id = $1 AND month > $2 AND NOT manual', [enrollmentId, last]);
  const { rows: charges } = await db.query<{ id: number; amount: string; lessons: number }>(
    'SELECT id, amount, lessons FROM school_charges WHERE enrollment_id = $1 AND month = $2 AND NOT manual',
    [enrollmentId, last],
  );
  const ch = charges[0];
  if (!ch) return;
  const group = { days: e.days, startedOn: e.started_on };
  const c = monthCharge(Number(e.monthly_price), group, { joinedOn: e.joined_on, leftOn: e.left_on }, last);
  if (last < monthBounds(today).first) {
    // Ушёл задним числом. Цена того месяца — в его начислении (нынешняя могла стать другой), а расписание могло поменяться —
    // поэтому долю месяца до ухода берём по одному и тому же календарю и на неё умножаем начисленное
    const whole = monthCharge(0, group, { joinedOn: e.joined_on, leftOn: null }, last)?.lessons ?? 0;
    const caught = c?.lessons ?? 0;
    if (caught === whole) return;
    if (caught > 0) {
      const amount = Math.round((Number(ch.amount) * caught) / whole / 100) * 100;
      return void (await db.query('UPDATE school_charges SET amount = $2, lessons = $3 WHERE id = $1', [ch.id, amount, Math.max(1, Math.round((ch.lessons * caught) / whole))]));
    }
  }
  if (!c) return void (await db.query('DELETE FROM school_charges WHERE id = $1', [ch.id]));
  await db.query('UPDATE school_charges SET amount = $2, lessons = $3, total_lessons = $4 WHERE id = $1', [ch.id, c.amount, c.lessons, c.totalLessons]);
}
