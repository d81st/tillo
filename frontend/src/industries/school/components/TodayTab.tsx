import { useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { addDays, todayISO } from '../../../shared/format';
import { Badge, Button, EmptyState, ErrorState, IconButton, SkeletonGrid, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle } from '../../../shared/ui';
import { cn } from '@/lib/utils';
import { dayTitle } from '../school.format';
import type { LessonSlot } from '../school.types';
import LessonSheet from './LessonSheet';
import * as schoolApi from '../school.api';

/** Занятия дня по расписанию: кто ведёт, сколько учеников, отмечено ли */
export default function TodayTab({ canUnmark }: { canUnmark: boolean }) {
  const [date, setDate] = useState(todayISO());
  const day = usePolling(() => schoolApi.lessons<{ date: string; lessons: LessonSlot[] }>(date), 60000, [date]);
  const [open, setOpen] = useState<LessonSlot | null>(null);
  const today = todayISO();
  const list = day.data?.lessons ?? [];

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <IconButton icon="chevronLeft" label="Предыдущий день" onClick={() => setDate(addDays(date, -1))} />
        <div className="min-w-0 flex-1 text-center font-semibold capitalize">{date === today ? `Сегодня, ${dayTitle(date)}` : dayTitle(date)}</div>
        <IconButton icon="chevronRight" label="Следующий день" onClick={() => setDate(addDays(date, 1))} />
        {date !== today && <Button size="sm" tone="ghost" onClick={() => setDate(today)}>Сегодня</Button>}
      </div>
      {day.error && <ErrorState message={day.error} onRetry={day.refresh} />}
      {day.loading && !day.data && <SkeletonGrid count={3} />}
      {day.data && !list.length && <EmptyState icon="calendar" title="Занятий нет" text="По расписанию групп в этот день уроков нет." />}
      <div className={cn(cardList, cardListCols)}>
        {list.map((l) => {
          const marked = l.marks.present + l.marks.late + l.marks.absent + l.marks.excused;
          return (
            <article key={l.groupId} {...cardItem()} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div className="flex items-start gap-2">
                <div className="w-14 shrink-0 font-mono text-[18px] font-bold tabular-nums">{l.startsAt}</div>
                <div className={itemMain}>
                  <div className={itemTitle}>{l.groupName}</div>
                  <div className={itemSub}>
                    {l.courseName}{l.room ? ` · каб. ${l.room}` : ''} · {l.durationMin} мин
                    {l.teacherName ? ` · ${l.teacherName}` : ''}
                  </div>
                </div>
                {l.held ? <Badge tone="success">Отмечено</Badge> : <Badge>{l.students} уч.</Badge>}
              </div>
              {l.held && (
                <div className="text-[13px] text-muted-foreground">
                  Пришли {l.marks.present + l.marks.late} из {marked}{l.marks.absent ? ` · не пришли ${l.marks.absent}` : ''}{l.marks.excused ? ` · уваж. ${l.marks.excused}` : ''}
                </div>
              )}
              {date <= today && (
                <Button size="sm" tone={l.held ? 'secondary' : 'primary'} icon="check" onClick={() => setOpen(l)}>
                  {l.held ? 'Изменить отметку' : 'Отметить занятие'}
                </Button>
              )}
            </article>
          );
        })}
      </div>
      {open && (
        <LessonSheet
          groupId={open.groupId}
          date={date}
          canUnmark={canUnmark}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            day.refresh();
          }}
        />
      )}
    </div>
  );
}
