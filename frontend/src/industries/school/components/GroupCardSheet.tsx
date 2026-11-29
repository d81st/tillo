import { useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { formatPhone, formatUZS, todayISO } from '../../../shared/format';
import { Badge, Button, ErrorState, IconButton, Sheet, Skeleton, useAction, useConfirm } from '../../../shared/ui';
import { cn } from '@/lib/utils';
import { MARKS, monthLabel, scheduleText, shiftMonth } from '../school.format';
import type { GroupCard, Mark } from '../school.types';
import LessonSheet from './LessonSheet';
import * as schoolApi from '../school.api';

const CELL: Record<Mark, string> = { present: 'text-money-in', late: 'text-amber-600', absent: 'text-money-out font-bold', excused: 'text-muted-foreground' };

/** Карточка группы: ученики с балансом и журнал посещаемости месяца */
export default function GroupCardSheet({
  groupId, money, canManage, onClose, onEdit, onEnroll, onStudent, onChanged,
}: {
  groupId: number;
  /** Видит деньги: балансы, телефоны родителей */
  money: boolean;
  canManage: boolean;
  onClose: () => void;
  onEdit: () => void;
  onEnroll: () => void;
  onStudent: (customerId: number) => void;
  onChanged: () => void;
}) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const card = usePolling(() => schoolApi.groupCard<GroupCard>(groupId, month), 0, [groupId, month]);
  const [lesson, setLesson] = useState<string | null>(null);
  const c = card.data;
  const today = todayISO();

  const archive = async () => {
    const ok = await confirm({ title: 'Закрыть группу?', message: 'Группа уйдёт в архив. Учеников в ней быть не должно.', confirmText: 'Закрыть', danger: true });
    if (!ok.ok) return;
    const r = await run(() => schoolApi.archiveGroup(groupId, true), { success: 'Группа закрыта' });
    if (r) { onChanged(); onClose(); }
  };

  return (
    <Sheet title={c?.group.name ?? 'Группа'} onClose={onClose} wide>
      {card.error && <ErrorState message={card.error} onRetry={card.refresh} />}
      {!c && !card.error && <Skeleton lines={6} />}
      {c && (
        <div className="flex flex-col gap-3">
          <div className="text-[14px] text-muted-foreground">
            {c.group.courseName} · {scheduleText(c.group.days, c.group.startsAt, c.group.durationMin)}{c.group.room ? ` · каб. ${c.group.room}` : ''}
            <br />
            {c.group.teacherName ? `Учитель: ${c.group.teacherName}` : 'Учитель не назначен'}
            {money && ` · ${formatUZS(c.group.monthlyPrice)} в месяц`}
            {c.group.capacity ? ` · мест ${c.group.students}/${c.group.capacity}` : ''}
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" tone="primary" icon="plus" onClick={onEnroll}>Записать ученика</Button>
              <Button size="sm" icon="edit" onClick={onEdit}>Изменить</Button>
              <Button size="sm" tone="ghost" disabled={pending} onClick={archive}>Закрыть группу</Button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <IconButton icon="chevronLeft" label="Прошлый месяц" onClick={() => setMonth(shiftMonth(month, -1))} />
            <div className="flex-1 text-center font-semibold capitalize">{monthLabel(month)}</div>
            <IconButton icon="chevronRight" label="Следующий месяц" onClick={() => setMonth(shiftMonth(month, 1))} />
          </div>

          {!c.students.length ? (
            <div className="text-[14px] text-muted-foreground">В этом месяце в группе нет учеников.</div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-max border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="sticky left-0 z-10 bg-card px-2 py-1.5 text-left font-semibold">Ученик</th>
                    {c.dates.map((d) => (
                      <th key={d.date} className="px-1 py-1.5 text-center font-semibold">
                        <button
                          type="button"
                          disabled={d.date > today}
                          onClick={() => setLesson(d.date)}
                          className={cn('min-w-8 rounded px-1 tabular-nums', d.held ? 'bg-money-in/12 text-money-in' : 'hover:bg-surface-2', !d.scheduled && 'italic', d.date > today && 'opacity-40')}
                          title={d.held ? 'Занятие отмечено' : 'Отметить занятие'}
                        >
                          {Number(d.date.slice(8, 10))}
                        </button>
                      </th>
                    ))}
                    {money && <th className="px-2 py-1.5 text-right font-semibold">Баланс</th>}
                  </tr>
                </thead>
                <tbody>
                  {c.students.map((s) => (
                    <tr key={s.enrollmentId} className="border-b border-border last:border-b-0">
                      <td className="sticky left-0 z-10 bg-card px-2 py-1.5">
                        <button type="button" className="text-left font-semibold hover:underline disabled:no-underline" disabled={!money} onClick={() => onStudent(s.customerId)}>
                          {s.name}
                        </button>
                        {s.leftOn && <div className="text-[11.5px] text-muted-foreground">ушёл {s.leftOn.slice(8, 10)}.{s.leftOn.slice(5, 7)}</div>}
                        {money && s.parentPhone && <div className="text-[11.5px] text-muted-foreground">{formatPhone(s.parentPhone)}</div>}
                      </td>
                      {c.dates.map((d) => {
                        const m = c.marks[s.enrollmentId]?.[d.date];
                        return (
                          <td key={d.date} className={cn('px-1 py-1.5 text-center', m && CELL[m])}>
                            {m ? MARKS[m].short : d.held ? '·' : ''}
                          </td>
                        );
                      })}
                      {money && (
                        <td className={cn('px-2 py-1.5 text-right tabular-nums', s.balance < 0 ? 'text-money-out' : s.balance > 0 ? 'text-money-in' : '')}>
                          {s.balance === 0 ? '0' : formatUZS(s.balance)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap gap-2 text-[12px] text-muted-foreground">
            <span>Нажмите на число — отметить занятие.</span>
            {(['present', 'late', 'absent', 'excused'] as Mark[]).map((m) => <Badge key={m} tone={MARKS[m].tone}>{MARKS[m].short} {MARKS[m].label.toLowerCase()}</Badge>)}
          </div>
        </div>
      )}
      {lesson && (
        <LessonSheet
          groupId={groupId}
          date={lesson}
          canUnmark={canManage}
          onClose={() => setLesson(null)}
          onDone={() => {
            setLesson(null);
            card.refresh();
            onChanged();
          }}
        />
      )}
    </Sheet>
  );
}
