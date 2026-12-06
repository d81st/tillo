import { useEffect, useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { formatUZS } from '../../../shared/format';
import { Button, ErrorState, Field, Sheet, SheetActions, Skeleton, useAction } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { MARKS, dayTitle } from '../school.format';
import type { LessonSheet as Sheet_, Mark } from '../school.types';
import * as schoolApi from '../school.api';

const ORDER: Mark[] = ['present', 'late', 'absent', 'excused'];

const TONE: Record<Mark, string> = {
  present: 'data-[on=true]:bg-money-in/15 data-[on=true]:text-money-in data-[on=true]:border-money-in/50',
  late: 'data-[on=true]:bg-amber-500/15 data-[on=true]:text-amber-600 data-[on=true]:border-amber-500/50',
  absent: 'data-[on=true]:bg-money-out/15 data-[on=true]:text-money-out data-[on=true]:border-money-out/50',
  excused: 'data-[on=true]:bg-surface-2 data-[on=true]:text-foreground data-[on=true]:border-foreground/30',
};

/**
 * Отметка занятия: по умолчанию все «пришёл» — учитель меняет только отсутствующих.
 * Сохранение — занятие проведено; родителям пропустивших уходит сообщение в Telegram.
 */
export default function LessonSheet({ groupId, date, canUnmark, onClose, onDone }: { groupId: number; date: string; canUnmark?: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const sheet = usePolling(() => schoolApi.lessonSheet<Sheet_>(groupId, date), 0, [groupId, date]);
  const [marks, setMarks] = useState<Record<number, Mark>>({});
  const [topic, setTopic] = useState('');

  useEffect(() => {
    if (!sheet.data) return;
    setMarks(Object.fromEntries(sheet.data.roster.map((r) => [r.enrollmentId, r.status ?? 'present'])));
    setTopic(sheet.data.topic);
  }, [sheet.data]);

  const s = sheet.data;
  const absent = Object.values(marks).filter((m) => m === 'absent').length;
  const save = () =>
    run(
      () => schoolApi.markAttendance<{ notified: number }>(groupId, { date, topic, marks: Object.entries(marks).map(([id, status]) => ({ enrollmentId: Number(id), status })) }),
      { success: 'Занятие отмечено' },
    ).then((r) => {
      if (r) onDone();
    });
  const unmark = () => run(() => schoolApi.unmarkLesson(groupId, date), { success: 'Отметка снята' }).then((r) => r && onDone());

  return (
    <Sheet
      title={s ? `${s.group.name} · ${dayTitle(date)}` : 'Занятие'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={s?.held ? 'Сохранить' : 'Занятие проведено'} onPrimary={save} loading={pending} disabled={!s || !s.roster.length} />}
    >
      {sheet.error && <ErrorState message={sheet.error} onRetry={sheet.refresh} />}
      {!s && !sheet.error && <Skeleton lines={5} />}
      {s && (
        <div className="flex flex-col gap-3">
          <div className="text-[13.5px] text-muted-foreground">
            {s.group.courseName} · {s.group.startsAt}{s.group.room ? ` · каб. ${s.group.room}` : ''}{s.group.teacherName ? ` · ${s.group.teacherName}` : ''}
            {s.offSchedule && <div className="mt-1 text-amber-600">По расписанию в этот день занятия нет — отметка будет как перенос или дополнительное занятие.</div>}
          </div>
          {!s.roster.length && <div className="text-[14px] text-muted-foreground">В этот день в группе нет учеников.</div>}
          <div className="flex flex-col divide-y divide-border rounded-md border border-border">
            {s.roster.map((r) => (
              <div key={r.enrollmentId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1 basis-full sm:basis-0">
                  <div className="truncate font-semibold">{r.name}</div>
                  {r.balance !== null && r.balance < 0 && <div className="text-[12.5px] text-money-out">долг {formatUZS(-r.balance)}</div>}
                </div>
                <div className="flex flex-1 gap-1 sm:flex-none">
                  {ORDER.map((m) => (
                    <button
                      key={m}
                      type="button"
                      data-on={marks[r.enrollmentId] === m}
                      onClick={() => setMarks((cur) => ({ ...cur, [r.enrollmentId]: m }))}
                      className={cn('min-h-10 lg:min-h-9 flex-1 rounded-md border border-border px-2.5 text-[13px] font-semibold text-muted-foreground transition-colors sm:flex-none', TONE[m])}
                    >
                      {MARKS[m].label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {absent > 0 && <div className="text-[13px] text-muted-foreground">Не пришли: {absent}. Родителям, которые подключили Telegram-бот, придёт сообщение.</div>}
          <Field label="Тема занятия" hint="Можно не заполнять">
            <Input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} placeholder="Present Perfect, упражнения 4–7" />
          </Field>
          {s.held && canUnmark && (
            <Button tone="ghost" size="sm" className="self-start text-money-out" disabled={pending} onClick={unmark}>
              Снять отметку — занятия не было
            </Button>
          )}
        </div>
      )}
    </Sheet>
  );
}
