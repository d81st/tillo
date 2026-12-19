import type { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { withTx, num } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { changed } from '../../core/live/index.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { HttpError } from '../../middleware/errors.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { lessonDates, monthBounds, weekday } from './school.billing.js';
import { getGroup, listGroups } from './school.courses.service.js';
import { accrueNow } from './school.students.service.js';
import type { attendanceSchema } from './school.schema.js';
import type { GroupCard, LessonSheet, LessonSlot, Mark } from './school.types.js';

/** Занятия и посещаемость. Учитель видит и отмечает только свои группы */

/** Сколько дней назад учитель ещё может отметить занятие (администратор — без ограничения) */
const TEACHER_DAYS_BACK = 7;

const sees = (user: AuthUser) => can(user, 'school.manage') || can(user, 'school.pay') || can(user, 'reports.view');
const seesMoney = (user: AuthUser) => can(user, 'school.manage') || can(user, 'school.pay') || can(user, 'reports.view');

/** Группа доступна: всем, кто ведёт центр, а учителю — только своя */
async function groupFor(user: AuthUser, groupId: number) {
  const g = await getGroup(pool, groupId);
  if (!sees(user) && g.teacherId !== user.id) throw new HttpError(403, 'Это не ваша группа', 'FORBIDDEN');
  return g;
}

const emptyMarks = (): Record<Mark, number> => ({ present: 0, late: 0, absent: 0, excused: 0 });

/** Занятия дня по расписанию (и отмеченные вне расписания) */
export async function lessonsOn(date: string, user: AuthUser): Promise<LessonSlot[]> {
  const teacherId = sees(user) ? undefined : user.id;
  const groups = (await listGroups({ teacherId })).filter((g) => g.startedOn <= date);
  const held = await query<{ group_id: number; status: Mark | null; n: number }>(
    `SELECT l.group_id, a.status, COUNT(a.id)::int AS n
     FROM school_lessons l LEFT JOIN school_attendance a ON a.lesson_id = l.id
     WHERE l.lesson_date = $1 GROUP BY 1, 2`,
    [date],
  );
  const heldGroups = new Set(held.rows.map((r) => r.group_id));
  const day = weekday(date);
  return groups
    .filter((g) => g.days.includes(day) || heldGroups.has(g.id))
    .map((g) => {
      const marks = emptyMarks();
      for (const r of held.rows.filter((x) => x.group_id === g.id && x.status)) marks[r.status!] = r.n;
      return {
        groupId: g.id,
        groupName: g.name,
        courseName: g.courseName,
        teacherId: g.teacherId,
        teacherName: g.teacherName,
        room: g.room,
        startsAt: g.startsAt,
        durationMin: g.durationMin,
        students: g.students,
        held: heldGroups.has(g.id),
        marks,
      };
    });
}

/** Лист отметки занятия: кто в группе в этот день и что уже отмечено */
export async function lessonSheet(groupId: number, date: string, user: AuthUser): Promise<LessonSheet> {
  const group = await groupFor(user, groupId);
  const money = seesMoney(user);
  if (money) await accrueNow();
  const lesson = await query<{ id: number; topic: string }>('SELECT id, topic FROM school_lessons WHERE group_id = $1 AND lesson_date = $2', [groupId, date]);
  const { rows } = await query(
    `SELECT e.id, e.customer_id, cu.name, a.status,
            ${money ? `COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.ref_type = 'school_enrollment' AND p.ref_id = e.id AND p.voided_at IS NULL), 0)
              - COALESCE((SELECT SUM(c.amount) FROM school_charges c WHERE c.enrollment_id = e.id), 0)` : 'NULL'} AS balance
     FROM school_enrollments e JOIN customers cu ON cu.id = e.customer_id
     LEFT JOIN school_attendance a ON a.enrollment_id = e.id AND a.lesson_id = $3
     WHERE e.group_id = $1 AND e.joined_on <= $2 AND (e.left_on IS NULL OR e.left_on >= $2)
     ORDER BY cu.name`,
    [groupId, date, lesson.rows[0]?.id ?? null],
  );
  return {
    group,
    date,
    held: !!lesson.rows[0],
    topic: lesson.rows[0]?.topic ?? '',
    offSchedule: !group.days.includes(weekday(date)),
    roster: rows.map((r) => ({ enrollmentId: r.id, customerId: r.customer_id, name: r.name, status: r.status, balance: r.balance === null ? null : num(r.balance) })),
  };
}

/**
 * Отметить занятие: занятие считается проведённым (учителю — оплата за занятие, если так договорились),
 * у каждого ученика — пришёл, опоздал, не пришёл или уважительная причина. Повторная отметка заменяет прежнюю.
 */
export async function markAttendance(groupId: number, d: z.infer<typeof attendanceSchema>, user: AuthUser): Promise<{ absent: Array<{ customerId: number; name: string }> }> {
  const group = await groupFor(user, groupId);
  const today = todayInBusinessTz();
  if (d.date > today) throw new HttpError(400, 'Занятие ещё не наступило', 'VALIDATION', 'date');
  if (d.date < group.startedOn) throw new HttpError(400, 'Группа тогда ещё не занималась', 'VALIDATION', 'date');
  if (!sees(user)) {
    const limit = new Date(Date.parse(`${today}T00:00:00Z`) - TEACHER_DAYS_BACK * 86_400_000).toISOString().slice(0, 10);
    if (d.date < limit) throw new HttpError(403, `Отметить можно занятия за последние ${TEACHER_DAYS_BACK} дней — старше исправит администратор`, 'FORBIDDEN');
  }
  return withTx(async (db) => {
    const roster = await db.query<{ id: number; customer_id: number; name: string }>(
      `SELECT e.id, e.customer_id, cu.name FROM school_enrollments e JOIN customers cu ON cu.id = e.customer_id
       WHERE e.group_id = $1 AND e.joined_on <= $2 AND (e.left_on IS NULL OR e.left_on >= $2)`,
      [groupId, d.date],
    );
    const inGroup = new Map(roster.rows.map((r) => [r.id, r]));
    for (const m of d.marks) {
      if (!inGroup.has(m.enrollmentId)) throw new HttpError(400, 'Ученик не из этой группы', 'VALIDATION', 'marks');
    }
    const pay = group.payKind === 'lesson' ? group.payValue : 0;
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO school_lessons (group_id, lesson_date, teacher_id, pay, topic, marked_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (group_id, lesson_date) DO UPDATE SET topic = EXCLUDED.topic, marked_by = EXCLUDED.marked_by, marked_at = now()
       RETURNING id`,
      [groupId, d.date, group.teacherId, pay, d.topic, user.id],
    );
    const lessonId = rows[0].id;
    const before = await db.query<{ enrollment_id: number; status: Mark }>('SELECT enrollment_id, status FROM school_attendance WHERE lesson_id = $1', [lessonId]);
    const was = new Map(before.rows.map((r) => [r.enrollment_id, r.status]));
    for (const m of d.marks) {
      await db.query(
        `INSERT INTO school_attendance (lesson_id, enrollment_id, status) VALUES ($1, $2, $3)
         ON CONFLICT (lesson_id, enrollment_id) DO UPDATE SET status = EXCLUDED.status`,
        [lessonId, m.enrollmentId, m.status],
      );
    }
    // Оплата учителя в «Зарплате» считается из занятий, оплат обучения и ставки группы — экраны «Зарплаты» узнают сами (живые данные)
    changed('payroll');
    await audit(db, user.id, 'school.attendance', 'school_lesson', lessonId, null, { groupId, date: d.date, marks: d.marks.length });
    // Кого отметили «не пришёл» впервые — родителям можно сообщить (Telegram)
    const absent = d.marks
      .filter((m) => m.status === 'absent' && was.get(m.enrollmentId) !== 'absent')
      .map((m) => ({ customerId: inGroup.get(m.enrollmentId)!.customer_id, name: inGroup.get(m.enrollmentId)!.name }));
    return { absent };
  });
}

/** Отметку занятия убрали (отметили не тот день): занятие больше не считается проведённым */
export async function unmarkLesson(groupId: number, date: string, user: AuthUser) {
  await groupFor(user, groupId);
  return withTx(async (db) => {
    const r = await db.query<{ id: number }>('DELETE FROM school_lessons WHERE group_id = $1 AND lesson_date = $2 RETURNING id', [groupId, date]);
    if (!r.rows[0]) throw new HttpError(404, 'Занятие не отмечено');
    // Оплата учителя в «Зарплате» считается из занятий, оплат обучения и ставки группы — экраны «Зарплаты» узнают сами (живые данные)
    changed('payroll');
    await audit(db, user.id, 'school.attendance.remove', 'school_lesson', r.rows[0].id, null, { groupId, date });
    return { ok: true };
  });
}

/** Карточка группы: ученики и журнал месяца */
export async function groupCard(groupId: number, month: string, user: AuthUser): Promise<GroupCard> {
  const group = await groupFor(user, groupId);
  const money = seesMoney(user);
  if (money) await accrueNow();
  const { first, last } = monthBounds(`${month}-01`);
  const students = await query(
    `SELECT e.id, e.customer_id, cu.name, COALESCE(s.parent_phone, '') AS parent_phone, e.joined_on::text, e.left_on::text, e.monthly_price,
            ${money ? `COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.ref_type = 'school_enrollment' AND p.ref_id = e.id AND p.voided_at IS NULL), 0)
              - COALESCE((SELECT SUM(c.amount) FROM school_charges c WHERE c.enrollment_id = e.id), 0)` : '0'} AS balance
     FROM school_enrollments e JOIN customers cu ON cu.id = e.customer_id LEFT JOIN school_students s ON s.customer_id = e.customer_id
     WHERE e.group_id = $1 AND e.joined_on <= $3 AND (e.left_on IS NULL OR e.left_on >= $2)
     ORDER BY e.left_on IS NOT NULL, cu.name`,
    [groupId, first, last],
  );
  const lessons = await query<{ id: number; lesson_date: string }>(
    'SELECT id, lesson_date::text FROM school_lessons WHERE group_id = $1 AND lesson_date BETWEEN $2 AND $3',
    [groupId, first, last],
  );
  const marks = await query<{ enrollment_id: number; lesson_date: string; status: Mark }>(
    `SELECT a.enrollment_id, l.lesson_date::text, a.status FROM school_attendance a JOIN school_lessons l ON l.id = a.lesson_id
     WHERE l.group_id = $1 AND l.lesson_date BETWEEN $2 AND $3`,
    [groupId, first, last],
  );
  const from = group.startedOn > first ? group.startedOn : first;
  const scheduled = from <= last ? lessonDates(group.days, from, last) : [];
  const heldDates = new Set(lessons.rows.map((l) => l.lesson_date));
  const dates = [...new Set([...scheduled, ...heldDates])].sort().map((date) => ({ date, held: heldDates.has(date), scheduled: scheduled.includes(date) }));
  const byStudent: GroupCard['marks'] = {};
  for (const m of marks.rows) (byStudent[m.enrollment_id] ??= {})[m.lesson_date] = m.status;
  return {
    group,
    month,
    dates,
    marks: byStudent,
    students: students.rows.map((r) => ({
      enrollmentId: r.id,
      customerId: r.customer_id,
      name: r.name,
      parentPhone: money ? r.parent_phone : '',
      groupId,
      groupName: group.name,
      courseName: group.courseName,
      joinedOn: r.joined_on,
      leftOn: r.left_on,
      monthlyPrice: money ? num(r.monthly_price) : 0,
      balance: num(r.balance),
    })),
  };
}
