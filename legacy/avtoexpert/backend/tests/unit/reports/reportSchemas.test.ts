import { describe, expect, it } from 'vitest';
import { takenSeqNumbers } from '../../../src/modules/reports/reports.number.js';
import {
  autosaveSchema,
  createReportSchema,
  step2Schema,
  step3Schema,
  step4Schema,
} from '../../../src/modules/reports/reports.schema.js';

const step1 = {
  expert_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  report_number: '30-4/09/07',
  report_date: '2026-09-30',
  application_date: '2026-09-29',
};

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? [] : (r.error?.issues.map((i) => i.message) ?? []);

describe('createReportSchema', () => {
  it('принимает номер, совпадающий с датой', () => {
    expect(createReportSchema.safeParse(step1).success).toBe(true);
  });

  it('отклоняет номер не по формату и с чужим днём', () => {
    expect(createReportSchema.safeParse({ ...step1, report_number: '99292929' }).success).toBe(
      false,
    );
    expect(
      messages(createReportSchema.safeParse({ ...step1, report_number: '29-4/09/07' })),
    ).toContain('День и месяц в номере должны совпадать с датой заключения');
  });

  it('отклоняет заявку позже заключения и дату из будущего', () => {
    expect(
      messages(createReportSchema.safeParse({ ...step1, application_date: '2026-10-01' })),
    ).toContain('Дата заявки не может быть позже даты заключения');
    expect(
      messages(
        createReportSchema.safeParse({
          ...step1,
          report_number: '01-1/01/07',
          report_date: '2099-01-01',
          application_date: '2099-01-01',
        }),
      ),
    ).toContain('Дата заключения не может быть в будущем');
  });
});

describe('takenSeqNumbers', () => {
  it('берёт только номера этого дня и месяца', () => {
    expect(
      takenSeqNumbers(['30-4/09/07', '30-1/09/07', '29-2/09/07', '30-3/10/07', '99292929'], '2026-09-30'),
    ).toEqual([1, 4]);
    expect(takenSeqNumbers(['3-2/10/07', '03-5/10/07'], '2026-10-03')).toEqual([2, 5]);
  });
});

describe('шаги 2–4 на сервере', () => {
  it('ограничивает год выпуска и длину текста', () => {
    expect(step2Schema.safeParse({ carYear: 1900 }).success).toBe(false);
    expect(step2Schema.safeParse({ carYear: 2015 }).success).toBe(true);
    expect(step2Schema.safeParse({ licensePlate: 'X'.repeat(51) }).success).toBe(false);
  });

  it('автосохранение не принимает неверный VIN, техпаспорт и год', () => {
    expect(autosaveSchema.safeParse({ vinCode: 'ABC12' }).success).toBe(false);
    expect(autosaveSchema.safeParse({ techPassport: 'FFFFY66554' }).success).toBe(false);
    expect(autosaveSchema.safeParse({ carYear: 1800 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ analog1Price: -5 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ analog1Price: 999_999 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ analog1Price: 0 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ analog1Price: 1_000_000 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ analog1Mileage: 2_000_001 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ analog1Mileage: 2_000_000 }).success).toBe(true);
    // Пустое и стёртое значение сохранить можно.
    expect(autosaveSchema.safeParse({ vinCode: '', techPassport: null }).success).toBe(true);
    expect(
      autosaveSchema.safeParse({ vinCode: 'XWB5M31BDCA084597', techPassport: 'AAF 1234567' })
        .success,
    ).toBe(true);
    expect(autosaveSchema.safeParse({ engineNumber: 'AB' }).success).toBe(false);
    expect(autosaveSchema.safeParse({ engineNumber: '' }).success).toBe(true);
  });

  it('сохраняет VIN, техпаспорт и номер двигателя заглавными буквами', () => {
    const lower = 'xwb5m31bdca084597';
    const autosave = autosaveSchema.safeParse({ vinCode: `  ${lower}  ` });
    expect(autosave.success).toBe(true);
    if (autosave.success) expect(autosave.data.vinCode).toBe('XWB5M31BDCA084597');

    const step2 = step2Schema.safeParse({ vinCode: lower });
    expect(step2.success).toBe(true);
    if (step2.success) expect(step2.data.vinCode).toBe('XWB5M31BDCA084597');

    expect(autosaveSchema.safeParse({ vinCode: 'XWB5M31BDCA08459I' }).success).toBe(false);
    expect(autosaveSchema.safeParse({ vinCode: '   ' }).success).toBe(false);

    const passport = autosaveSchema.safeParse({ techPassport: '  aaf 1234567  ' });
    expect(passport.success).toBe(true);
    if (passport.success) expect(passport.data.techPassport).toBe('AAF 1234567');

    const engine = step2Schema.safeParse({ engineNumber: 'f16d3 123456' });
    expect(engine.success).toBe(true);
    if (engine.success) expect(engine.data.engineNumber).toBe('F16D3 123456');
  });

  it('ФИО владельца и числа машины — как в форме, пустое значение можно стереть', () => {
    expect(autosaveSchema.safeParse({ ownerName: null }).success).toBe(true);
    expect(autosaveSchema.safeParse({ ownerName: '' }).success).toBe(true);
    expect(autosaveSchema.safeParse({ ownerName: 'Қурбонов Асад' }).success).toBe(true);
    expect(autosaveSchema.safeParse({ ownerName: '«INVEST EXPERT PRO» МЧЖ' }).success).toBe(
      true,
    );
    expect(autosaveSchema.safeParse({ ownerName: 'Иванов' }).success).toBe(false);
    expect(step2Schema.safeParse({ ownerName: '12345 678' }).success).toBe(false);

    expect(autosaveSchema.safeParse({ seats: null, doors: null }).success).toBe(true);
    expect(autosaveSchema.safeParse({ seats: 5, doors: 4 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ seats: 0 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ seats: 61 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ doors: 7 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ engineVolume: 499 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ engineVolume: 500 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ engineVolume: 10_000 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ enginePower: 19 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ enginePower: 1_000 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ engineCylinders: 0 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ engineCylinders: 4 }).success).toBe(true);
  });

  it('длинный текст в автосохранении отклоняется, а не падает в базе', () => {
    expect(autosaveSchema.safeParse({ ownerName: 'Я'.repeat(256) }).success).toBe(false);
    expect(autosaveSchema.safeParse({ ownerName: null }).success).toBe(true);
  });

  it('длинное название работы из сборника норм проходит', () => {
    const base = { hourly_rate: 120_000, paint_works: [], spare_parts: [], materials: [] };
    const work = { part_name: 'Д'.repeat(846), kind: 'removal', hours: 9.5, qty: 1 };
    expect(step4Schema.safeParse({ ...base, repair_works: [work] }).success).toBe(true);
  });

  it('название запчасти не длиннее столбца базы', () => {
    const base = { hourly_rate: 120_000, repair_works: [], paint_works: [], materials: [] };
    expect(
      step4Schema.safeParse({ ...base, spare_parts: [{ name: 'Фара', qty: 1, price: 500_000 }] })
        .success,
    ).toBe(true);
    expect(
      step4Schema.safeParse({
        ...base,
        spare_parts: [{ name: 'Ф'.repeat(256), qty: 1, price: 500_000 }],
      }).success,
    ).toBe(false);
  });
});

describe('защита от запросов в обход формы', () => {
  const step4 = (patch: Record<string, unknown>) => ({
    hourly_rate: 100_000,
    repair_works: [{ part_name: 'Капот', kind: 'repair', hours: 1, qty: 1 }],
    ...patch,
  });

  it('автосохранение проверяет все столбцы, которые пишет', () => {
    expect(autosaveSchema.safeParse({ passportMatch: 'abc' }).success).toBe(false);
    expect(autosaveSchema.safeParse({ productionStatus: 'x'.repeat(60) }).success).toBe(false);
    expect(autosaveSchema.safeParse({ mileageByMethod: 'x' }).success).toBe(false);
    expect(
      autosaveSchema.safeParse({ productionStatus: 'Снят с производства', passportMatch: true })
        .success,
    ).toBe(true);
  });

  it('ограничивает число строк, нормо-часы, нормо-час и суммы', () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({ name: `P${i}`, qty: 1, price: 1 }));
    expect(step4Schema.safeParse(step4({ spare_parts: rows })).success).toBe(false);
    expect(step4Schema.safeParse(step4({ hourly_rate: 2_000_000_000 })).success).toBe(false);
    expect(step4Schema.safeParse(step4({ hourly_rate: 999 })).success).toBe(false);
    expect(
      step4Schema.safeParse(
        step4({ repair_works: [{ part_name: 'A', kind: 'repair', hours: 500, qty: 1 }] }),
      ).success,
    ).toBe(false);
    expect(
      step4Schema.safeParse(step4({ spare_parts: [{ name: 'Фара', qty: 1, price: 2e12 }] }))
        .success,
    ).toBe(false);
    expect(
      step4Schema.safeParse(
        step4({
          repair_works: [{ part_name: 'A', kind: 'repair', hours: 1, qty: 1, type: 'x'.repeat(51) }],
        }),
      ).success,
    ).toBe(false);
    expect(step4Schema.safeParse(step4({})).success).toBe(true);
  });

  it('цену аналога и нового авто ниже миллиона сум и пробег аналога выше 2 млн км не принимает', () => {
    expect(step3Schema.safeParse({ analog2Price: 999_999 }).success).toBe(false);
    expect(step3Schema.safeParse({ analog2Price: 1_000_000 }).success).toBe(true);
    expect(step3Schema.safeParse({ analog3Price: 0 }).success).toBe(true);
    expect(step3Schema.safeParse({ factoryPrice: 500_000 }).success).toBe(false);
    expect(step3Schema.safeParse({ factoryPrice: 0 }).success).toBe(true);
    expect(step3Schema.safeParse({ factoryPrice: 1_000_000 }).success).toBe(true);
    expect(step3Schema.safeParse({ analog2Mileage: 2_000_001 }).success).toBe(false);
    expect(step3Schema.safeParse({ analog3Mileage: 2_000_000 }).success).toBe(true);
  });

  it('длину короче 2 м и экономический износ выше 20% не принимает, пустое стирает', () => {
    expect(autosaveSchema.safeParse({ carLengthM: null }).success).toBe(true);
    expect(autosaveSchema.safeParse({ carLengthM: 4.5 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ carLengthM: 2 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ carLengthM: 12 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ carLengthM: 1 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ carLengthM: 13 }).success).toBe(false);
    expect(step3Schema.safeParse({ carLengthM: 0 }).success).toBe(false);
    expect(autosaveSchema.safeParse({ economicWearPct: null }).success).toBe(true);
    expect(autosaveSchema.safeParse({ economicWearPct: 0 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ economicWearPct: 20 }).success).toBe(true);
    expect(autosaveSchema.safeParse({ economicWearPct: 21 }).success).toBe(false);
  });

  it('не принимает дату заключения раньше 2000 года', () => {
    const old = { ...step1, report_number: '01-1/01/07', report_date: '0001-01-01', application_date: '0001-01-01' };
    expect(createReportSchema.safeParse(old).success).toBe(false);
  });
});
