import { useQuery } from '@tanstack/react-query';
import { memo, useEffect, useRef, useState } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { useParams } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { REPORT_NUMBER_RE, type Step1FormData } from '@/features/reports/schema/step1.schema';
import { FieldError } from '@/shared/form/useIsolatedField';
import { reportService } from '../api/reportApi';

/** Окончание номера, одинаковое у всех заключений офиса. */
export const REPORT_NUMBER_SUFFIX = '07';

/** «30-4/09/07»: день и месяц из даты заключения, порядковый номер за день. */
export function buildReportNumber(isoDate: string, seq: string): string {
  const [, mm = '', dd = ''] = isoDate.split('-');
  return `${dd}-${seq}/${mm}/${REPORT_NUMBER_SUFFIX}`;
}

const seqOf = (number: string | undefined) => number?.trim().match(REPORT_NUMBER_RE)?.[2] ?? '';

/**
 * Номер заключения: эксперт вводит только порядковый номер за день, день и
 * месяц берутся из даты заключения. Свободный номер подставляется сам.
 */
export const ReportNumberField = memo(function ReportNumberField({
  control,
  setValue,
}: {
  control: Control<Step1FormData>;
  setValue: UseFormSetValue<Step1FormData>;
}) {
  const { id: reportId } = useParams<{ id?: string }>();
  const [date, number] = useWatch({ control, name: ['report_date', 'report_number'] });
  const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '');
  const [seq, setSeq] = useState(() => seqOf(number));
  const legacy = Boolean(number) && !seqOf(number);

  const info = useQuery({
    queryKey: ['report-number-info', date, reportId ?? null],
    queryFn: () => reportService.getNumberInfo(date, reportId),
    enabled: hasDate,
    staleTime: 30_000,
  });

  // Номер в форме следует за порядковым номером и датой: сменили дату —
  // день и месяц в номере сменились вслед за ней.
  const expected = hasDate && seq ? buildReportNumber(date, seq) : '';
  useEffect(() => {
    if (expected === number || (!expected && !number)) return;
    if (!expected && !hasDate) return;
    setValue('report_number', expected, { shouldValidate: true, shouldDirty: true });
  }, [expected, number, hasDate, setValue]);

  // Номер пришёл снаружи (загрузка заключения) — показать его порядковую часть.
  useEffect(() => {
    const loaded = seqOf(number);
    if (loaded) setSeq(loaded);
  }, [number]);

  // Номер ещё не введён — предложить свободный.
  const next = info.data?.next;
  // Один раз: если эксперт стёр номер, чтобы вписать свой, не мешаем.
  const suggested = useRef(false);
  useEffect(() => {
    if (!next || suggested.current) return;
    suggested.current = true;
    if (!seq) setSeq(String(next));
  }, [next, seq]);

  const [dd = '', mm = ''] = hasDate ? [date.slice(8, 10), date.slice(5, 7)] : ['ДД', 'ММ'];
  const taken = info.data?.taken ?? [];
  const isTaken = seq !== '' && taken.includes(Number(seq));

  return (
    <div className="group/field relative flex flex-col gap-2">
      <Label htmlFor="field-report_number_seq">
        Номер заключения<span className="text-destructive"> *</span>
      </Label>
      <div className="flex items-center gap-1.5 font-medium tabular-nums">
        <span className="rounded-md border bg-muted px-2.5 py-1.5 text-muted-foreground">
          {dd}-
        </span>
        <Input
          id="field-report_number_seq"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          disabled={!hasDate}
          placeholder="№"
          className="w-20 text-center"
          value={seq}
          onChange={(e) => setSeq(e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 4))}
        />
        <span className="rounded-md border bg-muted px-2.5 py-1.5 text-muted-foreground">
          /{mm}/{REPORT_NUMBER_SUFFIX}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {hasDate
          ? 'Введите порядковый номер за день; день и месяц берутся из даты заключения'
          : 'Сначала выберите дату заключения'}
      </p>
      {legacy && (
        <p className="text-sm text-amber-700">
          Сейчас номер «{number}» не по формату. Введите порядковый номер.
        </p>
      )}
      {isTaken && next && (
        <p className="text-sm text-amber-700">
          Номер {buildReportNumber(date, seq)} уже есть у другого заключения.{' '}
          <button
            type="button"
            className="font-medium text-primary underline-offset-4 hover:underline"
            onClick={() => setSeq(String(next))}
          >
            Взять свободный: {next}
          </button>
        </p>
      )}
      <FieldError name="report_number" />
    </div>
  );
});
