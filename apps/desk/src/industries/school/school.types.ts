/** Типы ответов сервера учебного центра — те же, что apps/hub/src/industries/school/school.types.ts (даты приходят строкой) */
export type PayKind = 'none' | 'percent' | 'lesson';
export type Mark = 'present' | 'late' | 'absent' | 'excused';

export interface CourseView {
  id: number;
  name: string;
  monthlyPrice: number;
  description: string;
  archived: boolean;
  groups: number;
}

export interface GroupView {
  id: number;
  courseId: number;
  courseName: string;
  name: string;
  teacherId: number | null;
  teacherName: string | null;
  room: string;
  days: number[];
  startsAt: string;
  durationMin: number;
  /** Цена группы в месяц: своя или курса */
  monthlyPrice: number;
  /** Своя цена группы; null — цена курса */
  ownPrice: number | null;
  capacity: number | null;
  payKind: PayKind;
  payValue: number;
  startedOn: string;
  archived: boolean;
  students: number;
}

/** Занятие дня: группа, у которой в этот день урок по расписанию */
export interface LessonSlot {
  groupId: number;
  groupName: string;
  courseName: string;
  teacherId: number | null;
  teacherName: string | null;
  room: string;
  startsAt: string;
  durationMin: number;
  students: number;
  /** Занятие отмечено (проведено) */
  held: boolean;
  marks: Record<Mark, number>;
}

export interface RosterRow {
  enrollmentId: number;
  customerId: number;
  name: string;
  status: Mark | null;
  /** Баланс — только тем, кто работает с деньгами; учителю не показывается */
  balance: number | null;
}

export interface LessonSheet {
  group: GroupView;
  date: string;
  held: boolean;
  topic: string;
  /** По расписанию в этот день занятия нет (отмечают перенос или дополнительное) */
  offSchedule: boolean;
  roster: RosterRow[];
}

export interface EnrollmentShort {
  enrollmentId: number;
  groupId: number;
  groupName: string;
  courseName: string;
  leftOn: string | null;
  balance: number;
}

export interface StudentRow {
  customerId: number;
  name: string;
  phone: string;
  parentName: string;
  parentPhone: string;
  groups: EnrollmentShort[];
  /** Сумма балансов по всем записям: меньше нуля — должен */
  balance: number;
}

export interface ChargeView {
  id: number;
  month: string;
  amount: number;
  lessons: number;
  totalLessons: number;
  manual: boolean;
  note: string;
}

export interface TuitionPaymentView {
  id: number;
  at: string;
  amount: number;
  method: string;
  kind: string;
}

export interface EnrollmentView extends EnrollmentShort {
  monthlyPrice: number;
  joinedOn: string;
  note: string;
  charged: number;
  paid: number;
  charges: ChargeView[];
  payments: TuitionPaymentView[];
  attendance: Record<Mark, number>;
}

export interface StudentCard {
  customerId: number;
  name: string;
  phone: string;
  parentName: string;
  parentPhone: string;
  note: string;
  balance: number;
  enrollments: EnrollmentView[];
}

export interface GroupCard {
  group: GroupView;
  /** Ученики группы (и ушедшие в этом месяце) — с балансом для тех, кто работает с деньгами */
  students: Array<EnrollmentShort & { customerId: number; name: string; parentPhone: string; joinedOn: string; monthlyPrice: number }>;
  /** Журнал месяца: даты занятий по расписанию и отметки */
  month: string;
  dates: Array<{ date: string; held: boolean; scheduled: boolean }>;
  marks: Record<number, Record<string, Mark>>;
}

export interface Debtor {
  enrollmentId: number;
  customerId: number;
  name: string;
  phone: string;
  parentName: string;
  parentPhone: string;
  groupName: string;
  leftOn: string | null;
  debt: number;
  lastPaymentAt: string | null;
}

export interface SchoolSummary {
  month: string;
  students: number;
  groups: number;
  charged: number;
  paid: number;
  debt: number;
  debtors: number;
  /** Доля посещённых занятий за месяц, % (null — отметок нет) */
  attendancePct: number | null;
}

export interface Teacher {
  id: number;
  name: string;
  role: string;
}
