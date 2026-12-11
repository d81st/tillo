import type { FastifyReply, FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { can } from '../../middleware/auth.js';
import {
  attendanceSchema, chargeEditSchema, courseSchema, settingsSchema, dateQuery, enrollSchema, enrollmentEditSchema, groupSchema, leaveSchema, monthQuery, paySchema, refundSchema, studentSchema,
} from './school.schema.js';
import { archiveCourse, archiveGroup, listCourses, listGroups, listTeachers, saveCourse, saveGroup } from './school.courses.service.js';
import { debtors, editCharge, editEnrollment, enroll, leave, listStudents, pay, refund, studentCard, summary, updateStudent } from './school.students.service.js';
import { groupCard, lessonSheet, lessonsOn, markAttendance, unmarkLesson } from './school.lessons.service.js';
import { notifyAbsent } from './school.notify.js';
import { getSettings, saveSettings } from './school.settings.service.js';

const thisMonth = () => todayInBusinessTz().slice(0, 7);
const id = (req: FastifyRequest) => parseId((req.params as { id: string }).id);
const query = (req: FastifyRequest) => req.query as Record<string, unknown>;
const archivedFlag = (req: FastifyRequest) => (req.body as { archived?: unknown } | undefined)?.archived !== false;
const created = <T>(reply: FastifyReply, v: Promise<T>) => (reply.code(201), v);

/**
 * Учебный центр: курсы, группы, ученики, оплата за месяц, посещаемость.
 * Деньги (баланс, оплата) видят те, кто ведёт центр; учитель — свои группы и отметку занятий. Родные маршруты Fastify.
 */
export const schoolRoutes: NativeRoutes = (r) => {
  const m = { module: 'school' } as const;
  const VIEW = { ...m, perms: ['school.manage' as const, 'school.pay' as const, 'school.own' as const, 'reports.view' as const] };
  const MONEY = { ...m, perms: ['school.manage' as const, 'school.pay' as const, 'reports.view' as const] };
  const MANAGE = { ...m, perms: ['school.manage' as const] };

  /* ---------- Курсы и группы ---------- */
  r.get('/courses', VIEW, async () => listCourses());
  r.post('/courses', MANAGE, async (req, reply) => created(reply, saveCourse(null, parseBody(courseSchema, req.body), req.user!.id)));
  r.put('/courses/:id(^\\d+$)', MANAGE, async (req) => saveCourse(id(req), parseBody(courseSchema, req.body), req.user!.id));
  r.post('/courses/:id(^\\d+$)/archive', MANAGE, async (req) => archiveCourse(id(req), archivedFlag(req), req.user!.id));

  r.get('/groups', VIEW, async (req) => {
    const all = can(req.user, 'school.manage') || can(req.user, 'school.pay') || can(req.user, 'reports.view');
    return listGroups({ teacherId: all ? undefined : req.user!.id, archived: query(req).archived === '1' });
  });
  r.post('/groups', MANAGE, async (req, reply) => created(reply, saveGroup(null, parseBody(groupSchema, req.body), req.user!.id)));
  r.put('/groups/:id(^\\d+$)', MANAGE, async (req) => saveGroup(id(req), parseBody(groupSchema, req.body), req.user!.id));
  r.post('/groups/:id(^\\d+$)/archive', MANAGE, async (req) => archiveGroup(id(req), archivedFlag(req), req.user!.id));
  r.get('/groups/:id(^\\d+$)', VIEW, async (req) => {
    const { month } = parseBody(monthQuery, req.query);
    return groupCard(id(req), month ?? thisMonth(), req.user!);
  });
  r.get('/teachers', MANAGE, async () => listTeachers());

  /* ---------- Занятия и посещаемость ---------- */
  r.get('/lessons', VIEW, async (req) => {
    const { date } = parseBody(dateQuery, req.query);
    const day = date ?? todayInBusinessTz();
    return { date: day, lessons: await lessonsOn(day, req.user!) };
  });
  r.get('/groups/:id(^\\d+$)/lesson', VIEW, async (req) => {
    const { date } = parseBody(dateQuery, req.query);
    return lessonSheet(id(req), date ?? todayInBusinessTz(), req.user!);
  });
  r.post('/groups/:id(^\\d+$)/attendance', { ...m, perms: ['school.manage', 'school.own'] }, async (req) => {
    const groupId = id(req);
    const d = parseBody(attendanceSchema, req.body);
    const out = await markAttendance(groupId, d, req.user!);
    // Родителям — сообщение о пропуске; сбой Telegram отметку не отменяет
    const notified = await notifyAbsent(groupId, d.date, out.absent).catch(() => 0);
    return { ok: true, notified };
  });
  r.delete('/groups/:id(^\\d+$)/attendance', MANAGE, async (req) => {
    const { date } = parseBody(dateQuery, req.query);
    return unmarkLesson(id(req), date ?? todayInBusinessTz(), req.user!);
  });

  /* ---------- Ученики и деньги ---------- */
  r.get('/students', MONEY, async (req) => listStudents(String(query(req).q ?? '').slice(0, 100)));
  r.get('/students/:id(^\\d+$)', MONEY, async (req) => studentCard(id(req)));
  r.put('/students/:id(^\\d+$)', MANAGE, async (req) => updateStudent(id(req), parseBody(studentSchema, req.body), req.user!.id));
  r.post('/enrollments', MANAGE, async (req, reply) => created(reply, enroll(parseBody(enrollSchema, req.body), req.user!)));
  r.put('/enrollments/:id(^\\d+$)', MANAGE, async (req) => editEnrollment(id(req), parseBody(enrollmentEditSchema, req.body), req.user!.id));
  r.post('/enrollments/:id(^\\d+$)/leave', MANAGE, async (req) => leave(id(req), parseBody(leaveSchema, req.body).leftOn, req.user!.id));
  r.post('/enrollments/:id(^\\d+$)/pay', { ...m, perms: ['school.pay'] }, async (req) => pay(id(req), parseBody(paySchema, req.body), req.user!));
  // Деньги из кассы назад — отдельное право (по умолчанию у администратора)
  r.post('/enrollments/:id(^\\d+$)/refund', { ...m, perms: ['school.refund'] }, async (req) => refund(id(req), parseBody(refundSchema, req.body), req.user!));
  r.put('/charges/:id(^\\d+$)', MANAGE, async (req) => editCharge(id(req), parseBody(chargeEditSchema, req.body), req.user!.id));
  r.get('/debtors', MONEY, async () => debtors());
  r.get('/summary', MONEY, async (req) => {
    const { month } = parseBody(monthQuery, req.query);
    return summary(month ?? thisMonth());
  });

  /* ---------- Настройки ---------- */
  r.get('/settings', { ...m, perms: ['school.manage', 'reports.view'] }, async () => getSettings());
  r.put('/settings', MANAGE, async (req) => saveSettings(parseBody(settingsSchema, req.body), req.user!.id));
};
