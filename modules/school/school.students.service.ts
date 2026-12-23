import type { z } from 'zod';
import { audit, type AuthUser, businessDayRange, changed, type Db, HttpError, likeContains, normalizePhone, num, payBack, pool, query, requireOpenShift, settle, todayInBusinessTz, withTx } from '@hub/kit';
import { accrue, monthBounds, trimAfterLeave } from './school.billing.js';
import type { chargeEditSchema, enrollSchema, enrollmentEditSchema, paySchema, refundSchema, studentSchema } from './school.schema.js';
import type { Debtor, EnrollmentShort, EnrollmentView, Mark, SchoolSummary, StudentCard, StudentRow } from './school.types.js';

/** Ученики, записи в группы и деньги за обучение */

const BALANCE = `
  COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.ref_type = 'school_enrollment' AND p.ref_id = e.id AND p.voided_at IS NULL), 0)
  - COALESCE((SELECT SUM(c.amount) FROM school_charges c WHERE c.enrollment_id = e.id), 0)`;

/** Начисления до сегодняшнего дня — перед любым показом денег */
export const accrueNow = (db: Db = pool) => accrue(db, todayInBusinessTz());

/**
 * Новый ученик — всегда новый клиент. Поиск «по имени без телефона», как в кассе, здесь опасен: два «Азиза»
 * без телефона стали бы одним учеником. Совпали и телефон, и имя — это тот же человек.
 */
async function createStudent(db: Db, s: z.infer<typeof studentSchema>): Promise<number> {
  const phone = normalizePhone(s.phone);
  const parentPhone = normalizePhone(s.parentPhone, 'parentPhone');
  let customerId: number | null = null;
  if (phone) {
    const same = await db.query<{ id: number }>('SELECT id FROM customers WHERE phone = $1 AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1', [phone, s.name]);
    customerId = same.rows[0]?.id ?? null;
  }
  if (customerId === null) {
    const { rows } = await db.query<{ id: number }>('INSERT INTO customers (name, phone) VALUES ($1, $2) RETURNING id', [s.name, phone]);
    customerId = rows[0].id;
  }
  await db.query(
    `INSERT INTO school_students (customer_id, parent_name, parent_phone, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (customer_id) DO UPDATE SET parent_name = COALESCE(NULLIF(EXCLUDED.parent_name, ''), school_students.parent_name),
       parent_phone = COALESCE(NULLIF(EXCLUDED.parent_phone, ''), school_students.parent_phone)`,
    [customerId, s.parentName, parentPhone, s.note],
  );
  return customerId;
}

/** Клиент из общей базы становится учеником (запись о родителе — пустая) */
async function ensureStudent(db: Db, customerId: number) {
  const c = await db.query('SELECT 1 FROM customers WHERE id = $1', [customerId]);
  if (!c.rows[0]) throw new HttpError(400, 'Ученик не найден', 'VALIDATION', 'customerId');
  await db.query('INSERT INTO school_students (customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING', [customerId]);
}

export async function enroll(d: z.infer<typeof enrollSchema>, user: AuthUser) {
  return withTx(async (db) => {
    const g = await db.query<{ archived_at: Date | null; capacity: number | null; price: string; started_on: string; students: number }>(
      `SELECT g.archived_at, g.capacity, COALESCE(g.monthly_price, c.monthly_price) AS price, g.started_on::text,
              (SELECT COUNT(*)::int FROM school_enrollments e WHERE e.group_id = g.id AND e.left_on IS NULL) AS students
       FROM school_groups g JOIN school_courses c ON c.id = g.course_id WHERE g.id = $1 FOR UPDATE OF g`,
      [d.groupId],
    );
    const group = g.rows[0];
    if (!group) throw new HttpError(400, 'Группа не найдена', 'VALIDATION', 'groupId');
    if (group.archived_at) throw new HttpError(400, 'Группа закрыта', 'VALIDATION', 'groupId');
    if (group.capacity !== null && group.students >= group.capacity) throw new HttpError(409, `В группе уже ${group.students} из ${group.capacity} мест`, 'GROUP_FULL');
    let customerId: number;
    if (d.customerId) {
      customerId = d.customerId;
      await ensureStudent(db, customerId);
    } else customerId = await createStudent(db, d.student!);
    const price = d.monthlyPrice ?? num(group.price);
    try {
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO school_enrollments (group_id, customer_id, monthly_price, joined_on, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [d.groupId, customerId, price, d.joinedOn, d.note, user.id],
      );
      // Записали задним числом — сразу начисляем и прошлые месяцы
      await accrue(db, todayInBusinessTz(), [rows[0].id]);
      await audit(db, user.id, 'school.enroll', 'school_enrollment', rows[0].id, null, { groupId: d.groupId, customerId, price, joinedOn: d.joinedOn });
      return { enrollmentId: rows[0].id, customerId };
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Ученик уже в этой группе', 'DUPLICATE');
      throw err;
    }
  });
}

async function lockEnrollment(db: Db, id: number) {
  const { rows } = await db.query<{ id: number; customer_id: number; group_id: number; joined_on: string; left_on: string | null; monthly_price: string }>(
    'SELECT id, customer_id, group_id, joined_on::text, left_on::text, monthly_price FROM school_enrollments WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Запись в группу не найдена');
  return rows[0];
}

/** Ушёл из группы: начисления после ухода убираются, месяц ухода — по доле занятий */
export async function leave(id: number, leftOn: string, userId: number) {
  return withTx(async (db) => {
    const e = await lockEnrollment(db, id);
    if (e.left_on) throw new HttpError(409, 'Ученик уже ушёл из этой группы', 'ALREADY_LEFT');
    if (leftOn < e.joined_on) throw new HttpError(400, 'Дата ухода раньше даты прихода', 'VALIDATION', 'leftOn');
    await accrue(db, todayInBusinessTz(), [id]);
    await db.query('UPDATE school_enrollments SET left_on = $2 WHERE id = $1', [id, leftOn]);
    await trimAfterLeave(db, id, todayInBusinessTz());
    await audit(db, userId, 'school.leave', 'school_enrollment', id, null, { leftOn });
    return { balance: await balanceOf(db, id) };
  });
}

/** Новая цена — с текущего месяца; прошлые начисления остаются как были */
export async function editEnrollment(id: number, d: z.infer<typeof enrollmentEditSchema>, userId: number) {
  return withTx(async (db) => {
    const e = await lockEnrollment(db, id);
    if (d.note !== undefined) await db.query('UPDATE school_enrollments SET note = $2 WHERE id = $1', [id, d.note]);
    if (d.monthlyPrice !== undefined && d.monthlyPrice !== num(e.monthly_price)) {
      const today = todayInBusinessTz();
      // Прошлые месяцы, до которых ещё не дошла очередь, — по прежней цене
      await accrue(db, today, [id]);
      await db.query('UPDATE school_enrollments SET monthly_price = $2 WHERE id = $1', [id, d.monthlyPrice]);
      const from = monthBounds(today).first;
      await db.query('DELETE FROM school_charges WHERE enrollment_id = $1 AND month >= $2 AND NOT manual', [id, from]);
      await accrue(db, today, [id]);
      await audit(db, userId, 'school.price', 'school_enrollment', id, { monthlyPrice: num(e.monthly_price) }, { monthlyPrice: d.monthlyPrice });
    }
    return { ok: true };
  });
}

async function balanceOf(db: Db, enrollmentId: number): Promise<number> {
  const { rows } = await db.query(`SELECT ${BALANCE} AS balance FROM school_enrollments e WHERE e.id = $1`, [enrollmentId]);
  return num(rows[0]?.balance);
}

/** Оплата обучения в кассу: в долг не пишется — долг за обучение и так виден по балансу */
export async function pay(id: number, d: z.infer<typeof paySchema>, user: AuthUser) {
  return withTx(async (db) => {
    const e = await lockEnrollment(db, id);
    const due = d.payments.reduce((s, p) => s + p.amount, 0);
    const shift = await requireOpenShift(db);
    await settle(db, { due, settlement: { payments: d.payments }, source: 'tuition', ref: { type: 'school_enrollment', id }, user, shiftId: shift.id, debtReason: 'Обучение' });
    // Оплата учителя в «Зарплате» считается из занятий, оплат обучения и ставки группы — экраны «Зарплаты» узнают сами (живые данные)
    changed('payroll');
    await audit(db, user.id, 'school.pay', 'school_enrollment', id, null, { amount: due, customerId: e.customer_id });
    return { balance: await balanceOf(db, id) };
  });
}

/** Вернуть переплату (ушёл, заплатив вперёд): не больше, чем на балансе */
export async function refund(id: number, d: z.infer<typeof refundSchema>, user: AuthUser) {
  return withTx(async (db) => {
    await lockEnrollment(db, id);
    await accrue(db, todayInBusinessTz(), [id]);
    const balance = await balanceOf(db, id);
    if (d.amount > balance) throw new HttpError(400, `Вернуть можно не больше переплаты: ${Math.max(0, balance).toLocaleString('ru-RU')} сум`, 'VALIDATION', 'amount');
    const shift = await requireOpenShift(db);
    await payBack(db, { amount: d.amount, method: d.method, source: 'tuition', ref: { type: 'school_enrollment', id }, userId: user.id, shiftId: shift.id, note: d.note || 'Возврат за обучение' });
    // Оплата учителя в «Зарплате» считается из занятий, оплат обучения и ставки группы — экраны «Зарплаты» узнают сами (живые данные)
    changed('payroll');
    await audit(db, user.id, 'school.refund', 'school_enrollment', id, null, { amount: d.amount, method: d.method });
    return { balance: balance - d.amount };
  });
}

/** Начисление за месяц вручную (болел, скидка на месяц): пересчёт его больше не трогает */
export async function editCharge(chargeId: number, d: z.infer<typeof chargeEditSchema>, userId: number) {
  return withTx(async (db) => {
    const whose = await db.query<{ enrollment_id: number }>('SELECT enrollment_id FROM school_charges WHERE id = $1', [chargeId]);
    if (!whose.rows[0]) throw new HttpError(404, 'Начисление не найдено');
    // Очередь — по записи, как у оплаты и возврата: иначе вернут переплату, которой уже нет
    await lockEnrollment(db, whose.rows[0].enrollment_id);
    const old = await db.query('SELECT enrollment_id, amount, note FROM school_charges WHERE id = $1 FOR UPDATE', [chargeId]);
    if (!old.rows[0]) throw new HttpError(404, 'Начисление не найдено');
    await db.query('UPDATE school_charges SET amount = $2, note = $3, manual = true, changed_by = $4 WHERE id = $1', [chargeId, d.amount, d.note, userId]);
    await audit(db, userId, 'school.charge', 'school_charge', chargeId, { amount: num(old.rows[0].amount), note: old.rows[0].note }, d);
    return { balance: await balanceOf(db, old.rows[0].enrollment_id) };
  });
}

export async function updateStudent(customerId: number, d: z.infer<typeof studentSchema>, userId: number) {
  return withTx(async (db) => {
    const s = await db.query('SELECT 1 FROM school_students WHERE customer_id = $1 FOR UPDATE', [customerId]);
    if (!s.rows[0]) throw new HttpError(404, 'Ученик не найден');
    await db.query('UPDATE customers SET name = $2, phone = $3 WHERE id = $1', [customerId, d.name, normalizePhone(d.phone)]);
    await db.query('UPDATE school_students SET parent_name = $2, parent_phone = $3, note = $4 WHERE customer_id = $1', [customerId, d.parentName, normalizePhone(d.parentPhone, 'parentPhone'), d.note]);
    await audit(db, userId, 'school.student.update', 'customer', customerId, null, d);
    return { ok: true };
  });
}

/* ============================== Чтение ============================== */

interface EnrRow {
  id: number;
  customer_id: number;
  group_id: number;
  group_name: string;
  course_name: string;
  left_on: string | null;
  balance: string;
}

const ENROLLMENTS = `
  SELECT e.id, e.customer_id, e.group_id, g.name AS group_name, c.name AS course_name, e.left_on::text, ${BALANCE} AS balance
  FROM school_enrollments e JOIN school_groups g ON g.id = e.group_id JOIN school_courses c ON c.id = g.course_id`;

const short = (r: EnrRow): EnrollmentShort => ({
  enrollmentId: r.id,
  groupId: r.group_id,
  groupName: r.group_name,
  courseName: r.course_name,
  leftOn: r.left_on,
  balance: num(r.balance),
});

/** Ученики: поиск по имени и телефонам (своему и родителя). Ушедшие из всех групп — только при поиске */
export async function listStudents(q: string): Promise<StudentRow[]> {
  await accrueNow();
  const term = q.trim();
  const { rows } = await query(
    `SELECT s.customer_id, cu.name, cu.phone, s.parent_name, s.parent_phone
     FROM school_students s JOIN customers cu ON cu.id = s.customer_id
     WHERE ($1 = '' AND EXISTS (SELECT 1 FROM school_enrollments e WHERE e.customer_id = s.customer_id AND e.left_on IS NULL))
        OR ($1 <> '' AND (lower(cu.name) LIKE $3 ESCAPE '\\' OR lower(coalesce(s.parent_name, '')) LIKE $3 ESCAPE '\\'
          OR ($2 <> '' AND (cu.phone LIKE '%' || $2 || '%' OR s.parent_phone LIKE '%' || $2 || '%'))))
     ORDER BY cu.name LIMIT 300`,
    [term, term.replace(/\D/g, ''), likeContains(term)],
  );
  if (!rows.length) return [];
  const enr = await query<EnrRow>(`${ENROLLMENTS} WHERE e.customer_id = ANY($1) ORDER BY e.left_on IS NOT NULL, e.joined_on DESC`, [rows.map((r) => r.customer_id)]);
  const byCustomer = new Map<number, EnrollmentShort[]>();
  for (const e of enr.rows) byCustomer.set(e.customer_id, [...(byCustomer.get(e.customer_id) ?? []), short(e)]);
  return rows.map((r) => {
    const groups = byCustomer.get(r.customer_id) ?? [];
    return { customerId: r.customer_id, name: r.name, phone: r.phone, parentName: r.parent_name, parentPhone: r.parent_phone, groups, balance: groups.reduce((s, g) => s + g.balance, 0) };
  });
}

export async function studentCard(customerId: number): Promise<StudentCard> {
  await accrueNow();
  const s = await query(
    `SELECT s.customer_id, cu.name, cu.phone, s.parent_name, s.parent_phone, s.note
     FROM school_students s JOIN customers cu ON cu.id = s.customer_id WHERE s.customer_id = $1`,
    [customerId],
  );
  const st = s.rows[0];
  if (!st) throw new HttpError(404, 'Ученик не найден');
  const enr = await query<EnrRow & { monthly_price: string; joined_on: string; note: string }>(
    `SELECT e.id, e.customer_id, e.group_id, g.name AS group_name, c.name AS course_name, e.left_on::text, ${BALANCE} AS balance,
            e.monthly_price, e.joined_on::text, e.note
     FROM school_enrollments e JOIN school_groups g ON g.id = e.group_id JOIN school_courses c ON c.id = g.course_id
     WHERE e.customer_id = $1 ORDER BY e.left_on IS NOT NULL, e.joined_on DESC`,
    [customerId],
  );
  const ids = enr.rows.map((e) => e.id);
  const [charges, payments, att] = await Promise.all([
    query('SELECT id, enrollment_id, month::text, amount, lessons, total_lessons, manual, note FROM school_charges WHERE enrollment_id = ANY($1) ORDER BY month DESC', [ids]),
    query(`SELECT id, ref_id AS school_enrollment_id, created_at, amount, method, kind FROM payments
           WHERE ref_type = 'school_enrollment' AND ref_id = ANY($1) AND voided_at IS NULL ORDER BY created_at DESC`, [ids]),
    query('SELECT enrollment_id, status, COUNT(*)::int AS n FROM school_attendance WHERE enrollment_id = ANY($1) GROUP BY 1, 2', [ids]),
  ]);
  const enrollments: EnrollmentView[] = enr.rows.map((e) => {
    const ch = charges.rows.filter((c) => c.enrollment_id === e.id);
    const pays = payments.rows.filter((p) => p.school_enrollment_id === e.id);
    const attendance: Record<Mark, number> = { present: 0, late: 0, absent: 0, excused: 0 };
    for (const a of att.rows.filter((x) => x.enrollment_id === e.id)) attendance[a.status as Mark] = a.n;
    return {
      ...short(e),
      monthlyPrice: num(e.monthly_price),
      joinedOn: e.joined_on,
      note: e.note,
      charged: ch.reduce((sum, c) => sum + num(c.amount), 0),
      paid: pays.reduce((sum, p) => sum + num(p.amount), 0),
      charges: ch.map((c) => ({ id: c.id, month: c.month.slice(0, 7), amount: num(c.amount), lessons: c.lessons, totalLessons: c.total_lessons, manual: c.manual, note: c.note })),
      payments: pays.map((p) => ({ id: p.id, at: (p.created_at as Date).toISOString(), amount: num(p.amount), method: p.method, kind: p.kind })),
      attendance,
    };
  });
  return {
    customerId: st.customer_id,
    name: st.name,
    phone: st.phone,
    parentName: st.parent_name,
    parentPhone: st.parent_phone,
    note: st.note,
    balance: enrollments.reduce((sum, e) => sum + e.balance, 0),
    enrollments,
  };
}

/** Должники: записи с отрицательным балансом — сначала самые большие долги */
export async function debtors(): Promise<Debtor[]> {
  await accrueNow();
  const { rows } = await query(
    `SELECT * FROM (
       SELECT e.id, e.customer_id, cu.name, cu.phone, COALESCE(s.parent_name, '') AS parent_name, COALESCE(s.parent_phone, '') AS parent_phone,
              g.name AS group_name, e.left_on::text, ${BALANCE} AS balance,
              (SELECT MAX(p.created_at) FROM payments p WHERE p.ref_type = 'school_enrollment' AND p.ref_id = e.id AND p.voided_at IS NULL AND p.amount > 0) AS last_payment_at
       FROM school_enrollments e JOIN customers cu ON cu.id = e.customer_id JOIN school_groups g ON g.id = e.group_id
       LEFT JOIN school_students s ON s.customer_id = e.customer_id
     ) x WHERE balance < 0 ORDER BY balance, name`,
  );
  return rows.map((r) => ({
    enrollmentId: r.id,
    customerId: r.customer_id,
    name: r.name,
    phone: r.phone,
    parentName: r.parent_name,
    parentPhone: r.parent_phone,
    groupName: r.group_name,
    leftOn: r.left_on,
    debt: -num(r.balance),
    lastPaymentAt: r.last_payment_at ? (r.last_payment_at as Date).toISOString() : null,
  }));
}

/** Цифры месяца для шапки раздела */
export async function summary(month: string): Promise<SchoolSummary> {
  await accrueNow();
  const first = `${month}-01`;
  const range = await businessDayRange(pool, first, monthBounds(first).last);
  const { rows } = await query(
    `SELECT
       (SELECT COUNT(DISTINCT customer_id)::int FROM school_enrollments WHERE left_on IS NULL) AS students,
       (SELECT COUNT(*)::int FROM school_groups WHERE archived_at IS NULL) AS groups,
       (SELECT COALESCE(SUM(amount), 0) FROM school_charges WHERE month = $1::date) AS charged,
       (SELECT COALESCE(SUM(p.amount), 0) FROM payments p
        WHERE p.source = 'tuition' AND p.voided_at IS NULL AND p.created_at >= $2 AND p.created_at < $3) AS paid,
       (SELECT COALESCE(SUM(-b), 0) FROM (SELECT ${BALANCE} AS b FROM school_enrollments e) x WHERE b < 0) AS debt,
       (SELECT COUNT(*)::int FROM (SELECT ${BALANCE} AS b FROM school_enrollments e) x WHERE b < 0) AS debtors,
       (SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE a.status IN ('present', 'late')) / NULLIF(COUNT(*), 0))
        FROM school_attendance a JOIN school_lessons l ON l.id = a.lesson_id
        WHERE l.lesson_date >= $1::date AND l.lesson_date < ($1::date + interval '1 month')) AS att`,
    [first, range.from, range.to],
  );
  const r = rows[0];
  return {
    month,
    students: r.students,
    groups: r.groups,
    charged: num(r.charged),
    paid: num(r.paid),
    debt: num(r.debt),
    debtors: r.debtors,
    attendancePct: r.att === null ? null : Number(r.att),
  };
}
