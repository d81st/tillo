import { Router } from 'express';
import { requireModule } from '../../core/lib/modules.js';
import { todayInBusinessTz } from '../../core/lib/clock.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, can, requirePerm } from '../../middleware/auth.js';
import {
  attendanceSchema, chargeEditSchema, courseSchema, settingsSchema, dateQuery, enrollSchema, enrollmentEditSchema, groupSchema, leaveSchema, monthQuery, paySchema, refundSchema, studentSchema,
} from './school.schema.js';
import { archiveCourse, archiveGroup, listCourses, listGroups, listTeachers, saveCourse, saveGroup } from './school.courses.service.js';
import { debtors, editCharge, editEnrollment, enroll, leave, listStudents, pay, refund, studentCard, summary, updateStudent } from './school.students.service.js';
import { groupCard, lessonSheet, lessonsOn, markAttendance, unmarkLesson } from './school.lessons.service.js';
import { notifyAbsent } from './school.notify.js';
import { getSettings, saveSettings } from './school.settings.service.js';

/**
 * Учебный центр: курсы, группы, ученики, оплата за месяц, посещаемость.
 * Деньги (баланс, оплата) видят те, кто ведёт центр; учитель — свои группы и отметку занятий.
 */
export const schoolRouter = Router();

schoolRouter.use(authRequired, requireModule('school'));

const VIEW = ['school.manage', 'school.pay', 'school.own', 'reports.view'] as const;
const MONEY = ['school.manage', 'school.pay', 'reports.view'] as const;
const thisMonth = () => todayInBusinessTz().slice(0, 7);

/* ---------- Курсы и группы ---------- */

schoolRouter.get('/courses', requirePerm(...VIEW), asyncHandler(async (_req, res) => {
  res.json(await listCourses());
}));
schoolRouter.post('/courses', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.status(201).json(await saveCourse(null, parseBody(courseSchema, req.body), req.user!.id));
}));
schoolRouter.put('/courses/:id(\\d+)', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await saveCourse(parseId(req.params.id), parseBody(courseSchema, req.body), req.user!.id));
}));
schoolRouter.post('/courses/:id(\\d+)/archive', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await archiveCourse(parseId(req.params.id), req.body?.archived !== false, req.user!.id));
}));

schoolRouter.get('/groups', requirePerm(...VIEW), asyncHandler(async (req, res) => {
  const all = can(req.user, 'school.manage') || can(req.user, 'school.pay') || can(req.user, 'reports.view');
  res.json(await listGroups({ teacherId: all ? undefined : req.user!.id, archived: req.query.archived === '1' }));
}));
schoolRouter.post('/groups', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.status(201).json(await saveGroup(null, parseBody(groupSchema, req.body), req.user!.id));
}));
schoolRouter.put('/groups/:id(\\d+)', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await saveGroup(parseId(req.params.id), parseBody(groupSchema, req.body), req.user!.id));
}));
schoolRouter.post('/groups/:id(\\d+)/archive', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await archiveGroup(parseId(req.params.id), req.body?.archived !== false, req.user!.id));
}));
schoolRouter.get('/groups/:id(\\d+)', requirePerm(...VIEW), asyncHandler(async (req, res) => {
  const { month } = parseBody(monthQuery, req.query);
  res.json(await groupCard(parseId(req.params.id), month ?? thisMonth(), req.user!));
}));
schoolRouter.get('/teachers', requirePerm('school.manage'), asyncHandler(async (_req, res) => {
  res.json(await listTeachers());
}));

/* ---------- Занятия и посещаемость ---------- */

schoolRouter.get('/lessons', requirePerm(...VIEW), asyncHandler(async (req, res) => {
  const { date } = parseBody(dateQuery, req.query);
  const day = date ?? todayInBusinessTz();
  res.json({ date: day, lessons: await lessonsOn(day, req.user!) });
}));
schoolRouter.get('/groups/:id(\\d+)/lesson', requirePerm(...VIEW), asyncHandler(async (req, res) => {
  const { date } = parseBody(dateQuery, req.query);
  res.json(await lessonSheet(parseId(req.params.id), date ?? todayInBusinessTz(), req.user!));
}));
schoolRouter.post('/groups/:id(\\d+)/attendance', requirePerm('school.manage', 'school.own'), asyncHandler(async (req, res) => {
  const groupId = parseId(req.params.id);
  const d = parseBody(attendanceSchema, req.body);
  const out = await markAttendance(groupId, d, req.user!);
  // Родителям — сообщение о пропуске; сбой Telegram отметку не отменяет
  const notified = await notifyAbsent(groupId, d.date, out.absent).catch(() => 0);
  res.json({ ok: true, notified });
}));
schoolRouter.delete('/groups/:id(\\d+)/attendance', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  const { date } = parseBody(dateQuery, req.query);
  res.json(await unmarkLesson(parseId(req.params.id), date ?? todayInBusinessTz(), req.user!));
}));

/* ---------- Ученики и деньги ---------- */

schoolRouter.get('/students', requirePerm(...MONEY), asyncHandler(async (req, res) => {
  res.json(await listStudents(String(req.query.q ?? '').slice(0, 100)));
}));
schoolRouter.get('/students/:id(\\d+)', requirePerm(...MONEY), asyncHandler(async (req, res) => {
  res.json(await studentCard(parseId(req.params.id)));
}));
schoolRouter.put('/students/:id(\\d+)', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await updateStudent(parseId(req.params.id), parseBody(studentSchema, req.body), req.user!.id));
}));
schoolRouter.post('/enrollments', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.status(201).json(await enroll(parseBody(enrollSchema, req.body), req.user!));
}));
schoolRouter.put('/enrollments/:id(\\d+)', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await editEnrollment(parseId(req.params.id), parseBody(enrollmentEditSchema, req.body), req.user!.id));
}));
schoolRouter.post('/enrollments/:id(\\d+)/leave', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await leave(parseId(req.params.id), parseBody(leaveSchema, req.body).leftOn, req.user!.id));
}));
schoolRouter.post('/enrollments/:id(\\d+)/pay', requirePerm('school.pay'), asyncHandler(async (req, res) => {
  res.json(await pay(parseId(req.params.id), parseBody(paySchema, req.body), req.user!));
}));
// Деньги из кассы назад — отдельное право (по умолчанию у администратора)
schoolRouter.post('/enrollments/:id(\\d+)/refund', requirePerm('school.refund'), asyncHandler(async (req, res) => {
  res.json(await refund(parseId(req.params.id), parseBody(refundSchema, req.body), req.user!));
}));
schoolRouter.put('/charges/:id(\\d+)', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await editCharge(parseId(req.params.id), parseBody(chargeEditSchema, req.body), req.user!.id));
}));
schoolRouter.get('/debtors', requirePerm(...MONEY), asyncHandler(async (_req, res) => {
  res.json(await debtors());
}));
schoolRouter.get('/summary', requirePerm(...MONEY), asyncHandler(async (req, res) => {
  const { month } = parseBody(monthQuery, req.query);
  res.json(await summary(month ?? thisMonth()));
}));

/* ---------- Настройки ---------- */

schoolRouter.get('/settings', requirePerm('school.manage', 'reports.view'), asyncHandler(async (_req, res) => {
  res.json(await getSettings());
}));
schoolRouter.put('/settings', requirePerm('school.manage'), asyncHandler(async (req, res) => {
  res.json(await saveSettings(parseBody(settingsSchema, req.body), req.user!.id));
}));
