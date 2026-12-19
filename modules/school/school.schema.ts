import { z } from 'zod';
import { paymentPartSchema } from '@hub/kit';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — ГГГГ-ММ-ДД');
const month = z.string().regex(/^\d{4}-\d{2}$/, 'Месяц — ГГГГ-ММ');
const money = z.number().int().min(0).max(1_000_000_000);
const text = (max: number) => z.string().trim().max(max);

export const courseSchema = z.object({
  name: text(80).min(1, 'Название курса'),
  monthlyPrice: money,
  description: text(300).default(''),
});

export const groupSchema = z.object({
  courseId: z.number().int().positive(),
  name: text(80).min(1, 'Название группы'),
  teacherId: z.number().int().positive().nullable().default(null),
  room: text(40).default(''),
  days: z.array(z.number().int().min(0).max(6)).min(1, 'Выберите дни занятий').max(7).transform((d) => [...new Set(d)].sort()),
  startsAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время — ЧЧ:ММ'),
  durationMin: z.number().int().min(15).max(480),
  monthlyPrice: money.nullable().default(null),
  capacity: z.number().int().min(1).max(500).nullable().default(null),
  payKind: z.enum(['none', 'percent', 'lesson']).default('none'),
  payValue: money.default(0),
  startedOn: date,
}).refine((g) => g.payKind !== 'percent' || g.payValue <= 100, { message: 'Процент — от 0 до 100', path: ['payValue'] });

export const studentSchema = z.object({
  name: text(100).min(1, 'Имя ученика'),
  phone: text(30).default(''),
  parentName: text(100).default(''),
  parentPhone: text(30).default(''),
  note: text(500).default(''),
});

export const enrollSchema = z.object({
  groupId: z.number().int().positive(),
  /** Ученик уже есть — его номер; нет — новый ученик */
  customerId: z.number().int().positive().optional(),
  student: studentSchema.optional(),
  joinedOn: date,
  /** Цена в месяц для этого ученика (скидка); не задана — цена группы */
  monthlyPrice: money.optional(),
  note: text(300).default(''),
}).refine((b) => b.customerId || b.student, { message: 'Укажите ученика', path: ['student'] });

const leaveSchema = z.object({ leftOn: date });

export const enrollmentEditSchema = z.object({
  monthlyPrice: money.optional(),
  note: text(300).optional(),
});

export const paySchema = z.object({
  payments: z.array(paymentPartSchema).min(1, 'Укажите оплату').max(4),
});

export const refundSchema = z.object({
  amount: z.number().int().positive(),
  method: z.enum(['cash', 'card']),
  note: text(200).default(''),
});

export const chargeEditSchema = z.object({
  amount: money,
  note: text(200).min(1, 'Причина — например, «болел две недели»'),
});

export const attendanceSchema = z.object({
  date,
  topic: text(200).default(''),
  marks: z.array(z.object({ enrollmentId: z.number().int().positive(), status: z.enum(['present', 'late', 'absent', 'excused']) })).max(500),
});

export const monthQuery = z.object({ month: month.optional() });
export const dateQuery = z.object({ date: date.optional() });

export const settingsSchema = z.object({
  remindDay: z.number().int().refine((d) => d === 0 || (d >= 1 && d <= 28), 'Число от 1 до 28 или 0 — не напоминать'),
  notifyAbsent: z.boolean(),
});

const id = z.number().int().positive();

/* ---------- Вход серверных функций: номер из адреса — поле входа ---------- */
export const saveCourseSchema = courseSchema.extend({ id: id.optional() });
export const saveGroupSchema = groupSchema.extend({ id: id.optional() });
/** Убрать в архив (archived: true, по умолчанию) или вернуть из архива */
export const archiveSchema = z.object({ id, archived: z.boolean().optional() });
export const listGroupsSchema = z.object({ archived: z.boolean().optional() });
export const groupCardSchema = monthQuery.extend({ id });
export const groupDaySchema = dateQuery.extend({ id });
export const attendanceInputSchema = attendanceSchema.extend({ id });
export const studentsSchema = z.object({ q: z.string().max(100).optional() });
export const studentIdSchema = z.object({ id });
export const studentInputSchema = studentSchema.extend({ id });
export const enrollmentEditInputSchema = enrollmentEditSchema.extend({ id });
export const leaveInputSchema = leaveSchema.extend({ id });
export const payInputSchema = paySchema.extend({ id });
export const refundInputSchema = refundSchema.extend({ id });
export const chargeEditInputSchema = chargeEditSchema.extend({ id });
