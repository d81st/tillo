import type { z } from 'zod';
import { audit, changed, type Db, HttpError, num, numOrNull, query, todayInBusinessTz, withTx } from '@hub/kit';
import { accrue, monthBounds } from './school.billing.js';
import type { courseSchema, groupSchema } from './school.schema.js';
import type { CourseView, GroupView, PayKind } from './school.types.js';

/** Курсы и группы: справочник учебного центра */

export async function listCourses(): Promise<CourseView[]> {
  const { rows } = await query(
    `SELECT c.id, c.name, c.monthly_price, c.description, c.archived_at IS NOT NULL AS archived,
            (SELECT COUNT(*)::int FROM school_groups g WHERE g.course_id = c.id AND g.archived_at IS NULL) AS groups
     FROM school_courses c ORDER BY c.archived_at IS NOT NULL, c.name`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, monthlyPrice: num(r.monthly_price), description: r.description, archived: r.archived, groups: r.groups }));
}

export async function saveCourse(id: number | null, d: z.infer<typeof courseSchema>, userId: number): Promise<{ id: number }> {
  return withTx(async (db) => {
    if (id === null) {
      const { rows } = await db.query<{ id: number }>(
        'INSERT INTO school_courses (name, monthly_price, description) VALUES ($1, $2, $3) RETURNING id',
        [d.name, d.monthlyPrice, d.description],
      );
      await audit(db, userId, 'school.course.create', 'school_course', rows[0].id, null, d);
      return { id: rows[0].id };
    }
    const old = await db.query('SELECT name, monthly_price, description FROM school_courses WHERE id = $1 FOR UPDATE', [id]);
    if (!old.rows[0]) throw new HttpError(404, 'Курс не найден');
    await db.query('UPDATE school_courses SET name = $2, monthly_price = $3, description = $4 WHERE id = $1', [id, d.name, d.monthlyPrice, d.description]);
    await audit(db, userId, 'school.course.update', 'school_course', id, old.rows[0], d);
    return { id };
  });
}

export async function archiveCourse(id: number, archived: boolean, userId: number) {
  return withTx(async (db) => {
    const busy = await db.query('SELECT 1 FROM school_groups WHERE course_id = $1 AND archived_at IS NULL LIMIT 1', [id]);
    if (archived && busy.rows[0]) throw new HttpError(409, 'У курса есть действующие группы — сначала закройте их', 'COURSE_BUSY');
    const r = await db.query(`UPDATE school_courses SET archived_at = ${archived ? 'now()' : 'NULL'} WHERE id = $1`, [id]);
    if (!r.rowCount) throw new HttpError(404, 'Курс не найден');
    await audit(db, userId, archived ? 'school.course.archive' : 'school.course.restore', 'school_course', id);
    return { ok: true };
  });
}

const GROUP_SELECT = `
  SELECT g.id, g.course_id, c.name AS course_name, g.name, g.teacher_id,
         COALESCE(NULLIF(u.full_name, ''), u.username) AS teacher_name, g.room, g.days, to_char(g.starts_at, 'HH24:MI') AS starts_at,
         g.duration_min, COALESCE(g.monthly_price, c.monthly_price) AS price, g.monthly_price AS own_price, g.capacity,
         g.pay_kind, g.pay_value, g.started_on::text, g.archived_at IS NOT NULL AS archived,
         (SELECT COUNT(*)::int FROM school_enrollments e WHERE e.group_id = g.id AND e.left_on IS NULL) AS students
  FROM school_groups g JOIN school_courses c ON c.id = g.course_id LEFT JOIN users u ON u.id = g.teacher_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function groupView(r: any): GroupView {
  return {
    id: r.id,
    courseId: r.course_id,
    courseName: r.course_name,
    name: r.name,
    teacherId: r.teacher_id,
    teacherName: r.teacher_name ?? null,
    room: r.room,
    days: r.days.map(Number),
    startsAt: r.starts_at,
    durationMin: r.duration_min,
    monthlyPrice: num(r.price),
    ownPrice: numOrNull(r.own_price),
    capacity: r.capacity,
    payKind: r.pay_kind as PayKind,
    payValue: num(r.pay_value),
    startedOn: r.started_on,
    archived: r.archived,
    students: r.students,
  };
}

/** Группы; учителю (teacherId) — только его */
export async function listGroups(opts: { teacherId?: number; archived?: boolean } = {}): Promise<GroupView[]> {
  const { rows } = await query(
    `${GROUP_SELECT}
     WHERE ($1::int IS NULL OR g.teacher_id = $1) AND (g.archived_at IS NOT NULL) = $2
     ORDER BY to_char(g.starts_at, 'HH24:MI'), g.name`,
    [opts.teacherId ?? null, opts.archived ?? false],
  );
  return rows.map(groupView);
}

export async function getGroup(db: Db, id: number): Promise<GroupView> {
  const { rows } = await db.query(`${GROUP_SELECT} WHERE g.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Группа не найдена');
  return groupView(rows[0]);
}

async function checkRefs(db: Db, d: z.infer<typeof groupSchema>) {
  const c = await db.query('SELECT archived_at FROM school_courses WHERE id = $1', [d.courseId]);
  if (!c.rows[0]) throw new HttpError(400, 'Курс не найден', 'VALIDATION', 'courseId');
  if (c.rows[0].archived_at) throw new HttpError(400, 'Курс в архиве', 'VALIDATION', 'courseId');
  if (d.teacherId !== null) {
    const t = await db.query("SELECT 1 FROM users WHERE id = $1 AND is_active AND role NOT IN ('superadmin', 'owner')", [d.teacherId]);
    if (!t.rows[0]) throw new HttpError(400, 'Учитель не найден среди сотрудников', 'VALIDATION', 'teacherId');
  }
}

const DAY_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Накладки расписания: у учителя или в кабинете в те же дни и часы уже идёт другая группа.
 * Одного учителя в двух местах и два урока в одном кабинете центр замечает сразу, а не на уроке.
 */
async function checkOverlap(db: Db, id: number | null, d: z.infer<typeof groupSchema>) {
  const { rows } = await db.query<{ name: string; teacher_id: number | null; room: string; days: number[]; starts_at: string; duration_min: number }>(
    `SELECT name, teacher_id, room, days, to_char(starts_at, 'HH24:MI') AS starts_at, duration_min FROM school_groups
     WHERE archived_at IS NULL AND ($1::int IS NULL OR id <> $1)
       AND (($2::int IS NOT NULL AND teacher_id = $2) OR ($3 <> '' AND lower(room) = lower($3)))`,
    [id, d.teacherId, d.room.trim()],
  );
  const from = toMin(d.startsAt);
  const to = from + d.durationMin;
  for (const g of rows) {
    const days = g.days.map(Number).filter((x) => d.days.includes(x));
    const gFrom = toMin(g.starts_at);
    if (!days.length || !(from < gFrom + g.duration_min && gFrom < to)) continue;
    const when = `${days.map((x) => DAY_SHORT[x]).join(', ')} ${g.starts_at}`;
    if (d.teacherId !== null && g.teacher_id === d.teacherId) {
      throw new HttpError(409, `У учителя в это время уже группа «${g.name}» (${when})`, 'SCHEDULE_CONFLICT', 'teacherId');
    }
    throw new HttpError(409, `Кабинет ${d.room.trim()} в это время занят группой «${g.name}» (${when})`, 'SCHEDULE_CONFLICT', 'room');
  }
}

export async function saveGroup(id: number | null, d: z.infer<typeof groupSchema>, userId: number): Promise<GroupView> {
  return withTx(async (db) => {
    await checkRefs(db, d);
    await checkOverlap(db, id, d);
    const v = [d.courseId, d.name, d.teacherId, d.room, d.days, d.startsAt, d.durationMin, d.monthlyPrice, d.capacity, d.payKind, d.payKind === 'none' ? 0 : d.payValue, d.startedOn];
    let gid = id;
    if (gid === null) {
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO school_groups (course_id, name, teacher_id, room, days, starts_at, duration_min, monthly_price, capacity, pay_kind, pay_value, started_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        v,
      );
      gid = rows[0].id;
      await audit(db, userId, 'school.group.create', 'school_group', gid, null, d);
    } else {
      const old = await db.query('SELECT * FROM school_groups WHERE id = $1 FOR UPDATE', [gid]);
      if (!old.rows[0]) throw new HttpError(404, 'Группа не найдена');
      // Месяцы, до которых ещё не дошла очередь, — по прежнему расписанию
      const students = await db.query<{ id: number }>('SELECT id FROM school_enrollments WHERE group_id = $1', [gid]);
      await accrue(db, todayInBusinessTz(), students.rows.map((x) => x.id));
      // Дни и дата начала меняют число занятий в месяце — начисления прошлых месяцев от этого не меняются,
      // новые месяцы считаются по новому расписанию
      await db.query(
        `UPDATE school_groups SET course_id = $2, name = $3, teacher_id = $4, room = $5, days = $6, starts_at = $7, duration_min = $8,
                monthly_price = $9, capacity = $10, pay_kind = $11, pay_value = $12, started_on = $13 WHERE id = $1`,
        [gid, ...v],
      );
      await audit(db, userId, 'school.group.update', 'school_group', gid, old.rows[0], d);
    }
    // Учитель и ставка — с текущего месяца: сменили их в декабре — ноябрьская зарплата прежняя
    await db.query(
      `INSERT INTO school_group_pay (group_id, month, teacher_id, pay_kind, pay_value) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (group_id, month) DO UPDATE SET teacher_id = EXCLUDED.teacher_id, pay_kind = EXCLUDED.pay_kind, pay_value = EXCLUDED.pay_value`,
      [gid, id === null ? '2000-01-01' : monthBounds(todayInBusinessTz()).first, d.teacherId, d.payKind, d.payKind === 'none' ? 0 : d.payValue],
    );
    // Оплата учителя в «Зарплате» считается из занятий, оплат обучения и ставки группы — экраны «Зарплаты» узнают сами (живые данные)
    changed('payroll');
    return getGroup(db, gid);
  });
}

export async function archiveGroup(id: number, archived: boolean, userId: number) {
  return withTx(async (db) => {
    if (archived) {
      const busy = await db.query('SELECT COUNT(*)::int AS n FROM school_enrollments WHERE group_id = $1 AND left_on IS NULL', [id]);
      if (busy.rows[0].n > 0) throw new HttpError(409, `В группе ${busy.rows[0].n} учеников — сначала отметьте, что они ушли или перешли`, 'GROUP_BUSY');
    }
    const r = await db.query(`UPDATE school_groups SET archived_at = ${archived ? 'now()' : 'NULL'} WHERE id = $1`, [id]);
    if (!r.rowCount) throw new HttpError(404, 'Группа не найдена');
    await audit(db, userId, archived ? 'school.group.archive' : 'school.group.restore', 'school_group', id);
    return { ok: true };
  });
}

/** Кого можно назначить учителем: действующие сотрудники, кроме владельца */
/** Учителя для выбора в группе: все активные сотрудники, кроме владельца; мастера — первыми */
export async function listTeachers(): Promise<Array<{ id: number; name: string; role: string }>> {
  const { rows } = await query(
    `SELECT id, COALESCE(NULLIF(full_name, ''), username) AS name, role FROM users
     WHERE is_active AND role NOT IN ('superadmin', 'owner') ORDER BY role <> 'master', 2`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, role: r.role }));
}
