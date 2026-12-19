import { can, fn, todayInBusinessTz } from '@hub/kit';
import {
  archiveSchema,
  attendanceInputSchema,
  chargeEditInputSchema,
  dateQuery,
  enrollmentEditInputSchema,
  enrollSchema,
  groupCardSchema,
  groupDaySchema,
  leaveInputSchema,
  listGroupsSchema,
  monthQuery,
  payInputSchema,
  refundInputSchema,
  saveCourseSchema,
  saveGroupSchema,
  settingsSchema,
  studentIdSchema,
  studentInputSchema,
  studentsSchema,
} from './school.schema.js';
import { archiveCourse, archiveGroup, listCourses, listGroups, listTeachers, saveCourse, saveGroup } from './school.courses.service.js';
import { debtors, editCharge, editEnrollment, enroll, leave, listStudents, pay, refund, studentCard, summary, updateStudent } from './school.students.service.js';
import { groupCard, lessonSheet, lessonsOn, markAttendance, unmarkLesson } from './school.lessons.service.js';
import { notifyAbsent } from './school.notify.js';
import { getSettings, saveSettings } from './school.settings.service.js';

const thisMonth = () => todayInBusinessTz().slice(0, 7);

/**
 * Серверные функции учебного центра (учебник, глава 19): курсы, группы, ученики, оплата за месяц, посещаемость.
 * Деньги (баланс, оплата) видят те, кто ведёт центр; учитель — свои группы и отметку занятий.
 * Права — те же, что у адресов /api/school.
 */
const school = fn.meta({ module: 'school', live: ['school'] });
const view = school.meta({ perms: ['school.manage', 'school.pay', 'school.own', 'reports.view'] });
const money = school.meta({ perms: ['school.manage', 'school.pay', 'reports.view'] });
const manage = school.meta({ perms: ['school.manage'] });

export const schoolFns = {
  courses: {
    list: view.route({ method: 'GET' }).handler(() => listCourses()),
    /** Новый курс (без id) или изменение */
    save: manage.input(saveCourseSchema).handler(({ input: { id, ...d }, context }) => saveCourse(id ?? null, d, context.user.id)),
    archive: manage.input(archiveSchema).handler(({ input, context }) => archiveCourse(input.id, input.archived !== false, context.user.id)),
  },
  groups: {
    /** Группы: управляющему и кассиру — все, учителю — свои */
    list: view
      .route({ method: 'GET' })
      .input(listGroupsSchema)
      .handler(({ input, context }) => {
        const all = can(context.user, 'school.manage') || can(context.user, 'school.pay') || can(context.user, 'reports.view');
        return listGroups({ teacherId: all ? undefined : context.user.id, archived: !!input.archived });
      }),
    save: manage.input(saveGroupSchema).handler(({ input: { id, ...d }, context }) => saveGroup(id ?? null, d, context.user.id)),
    archive: manage.input(archiveSchema).handler(({ input, context }) => archiveGroup(input.id, input.archived !== false, context.user.id)),
    /** Карточка группы за месяц: ученики, занятия, посещаемость, деньги */
    card: view
      .route({ method: 'GET' })
      .input(groupCardSchema)
      .handler(({ input, context }) => groupCard(input.id, input.month ?? thisMonth(), context.user)),
    teachers: manage.route({ method: 'GET' }).handler(() => listTeachers()),
  },
  lessons: {
    /** Занятия дня (по умолчанию — сегодня) */
    day: view
      .route({ method: 'GET' })
      .input(dateQuery)
      .handler(async ({ input, context }) => {
        const day = input.date ?? todayInBusinessTz();
        return { date: day, lessons: await lessonsOn(day, context.user) };
      }),
    /** Лист занятия группы на дату: кто пришёл, кто нет */
    sheet: view
      .route({ method: 'GET' })
      .input(groupDaySchema)
      .handler(({ input, context }) => lessonSheet(input.id, input.date ?? todayInBusinessTz(), context.user)),
    /** Отметить занятие; родителям — сообщение о пропуске (сбой Telegram отметку не отменяет) */
    mark: school
      .meta({ perms: ['school.manage', 'school.own'] })
      .input(attendanceInputSchema)
      .handler(async ({ input: { id, ...d }, context }) => {
        const out = await markAttendance(id, d, context.user);
        const notified = await notifyAbsent(id, d.date, out.absent).catch(() => 0);
        return { ok: true, notified };
      }),
    unmark: manage.input(groupDaySchema).handler(({ input, context }) => unmarkLesson(input.id, input.date ?? todayInBusinessTz(), context.user)),
  },
  students: {
    list: money
      .route({ method: 'GET' })
      .input(studentsSchema)
      .handler(({ input }) => listStudents((input.q ?? '').slice(0, 100))),
    card: money.route({ method: 'GET' }).input(studentIdSchema).handler(({ input }) => studentCard(input.id)),
    save: manage.input(studentInputSchema).handler(({ input: { id, ...d }, context }) => updateStudent(id, d, context.user.id)),
    debtors: money.route({ method: 'GET' }).handler(() => debtors()),
  },
  enrollments: {
    /** Записать ученика в группу (новый ученик — общим клиентом) */
    create: manage.input(enrollSchema).handler(({ input, context }) => enroll(input, context.user)),
    save: manage.input(enrollmentEditInputSchema).handler(({ input: { id, ...d }, context }) => editEnrollment(id, d, context.user.id)),
    leave: manage.input(leaveInputSchema).handler(({ input, context }) => leave(input.id, input.leftOn, context.user.id)),
    pay: school.meta({ perms: ['school.pay'] }).input(payInputSchema).handler(({ input: { id, ...d }, context }) => pay(id, d, context.user)),
    /** Деньги из кассы назад — отдельное право (по умолчанию у администратора) */
    refund: school.meta({ perms: ['school.refund'] }).input(refundInputSchema).handler(({ input: { id, ...d }, context }) => refund(id, d, context.user)),
    /** Поправить начисление за месяц */
    editCharge: manage.input(chargeEditInputSchema).handler(({ input: { id, ...d }, context }) => editCharge(id, d, context.user.id)),
  },
  /** Сводка месяца: начислено, оплачено, долг */
  summary: money
    .route({ method: 'GET' })
    .input(monthQuery)
    .handler(({ input }) => summary(input.month ?? thisMonth())),
  settings: {
    get: school.meta({ perms: ['school.manage', 'reports.view'] }).route({ method: 'GET' }).handler(() => getSettings()),
    save: manage.input(settingsSchema).handler(({ input, context }) => saveSettings(input, context.user.id)),
  },
};
