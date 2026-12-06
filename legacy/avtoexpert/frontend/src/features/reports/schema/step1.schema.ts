import { z } from 'zod';

/** Номер заключения: «ДД-N/ММ/ГГ», например 30-1/09/07 (день-порядковый/месяц/…). */
export const REPORT_NUMBER_RE = /^(\d{1,2})-(\d{1,4})\/(\d{2})\/(\d{2})$/;

export const step1Schema = z
  .object({
    expert_id: z.string().min(1, 'Выберите эксперта'),
    report_number: z
      .string()
      .trim()
      .min(1, 'Введите номер заключения')
      .regex(REPORT_NUMBER_RE, 'Формат: день-номер/месяц/07, например 30-1/09/07'),
    report_date: z.string().min(1, 'Выберите дату заключения'),
    application_date: z.string().min(1, 'Выберите дату подачи заявки'),
  })
  .superRefine((d, ctx) => {
    const today = new Date().toISOString().slice(0, 10);
    if (d.report_date && d.report_date > today) {
      ctx.addIssue({
        code: 'custom',
        path: ['report_date'],
        message: 'Дата заключения не может быть в будущем',
      });
    }
    if (d.report_date && d.application_date && d.application_date > d.report_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['application_date'],
        message: 'Дата заявки не может быть позже даты заключения',
      });
    }
    // День и месяц в номере совпадают с датой заключения (30-1/09/07 → 30 сентября).
    const m = d.report_number.trim().match(REPORT_NUMBER_RE);
    const [, mm = 0, dd = 0] = d.report_date.split('-').map(Number);
    if (m && mm && dd && (Number(m[1]) !== dd || Number(m[3]) !== mm)) {
      ctx.addIssue({
        code: 'custom',
        path: ['report_number'],
        message: `День и месяц в номере должны совпадать с датой заключения: ${String(dd).padStart(2, '0')}-…/${String(mm).padStart(2, '0')}/…`,
      });
    }
  });

export type Step1FormData = z.infer<typeof step1Schema>;
