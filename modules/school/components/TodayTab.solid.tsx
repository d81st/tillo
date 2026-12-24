import { createSignal, For, Show } from 'solid-js';
import { addDays, todayISO } from '@/shared/format';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Busy, Badge, Button, EmptyState, ErrorState, PeriodNav, SkeletonGrid, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle } from '@/solid/shared/ui';
import { cn } from '@/lib/utils';
import { dayTitle } from '../school.format';
import type { LessonSlot } from '../school.types';
import LessonSheet from './LessonSheet.solid';
import { rpc } from '@/shared/rpc';

/** Занятия дня по расписанию: кто ведёт, сколько учеников, отмечено ли. Отметка учителя с телефона видна сразу */
export default function TodayTab(props: { rev: number; canUnmark: boolean }) {
  const [date, setDate] = createSignal(todayISO());
  const day = createLiveQuery({
    source: () => [date(), props.rev] as const,
    fetch: ([d]) => rpc.school.lessons.day({ date: d }),
    topics: ['school'],
    pollMs: 60000,
    key: 'groupId',
  });
  const [open, setOpen] = createSignal<LessonSlot | null>(null);
  const today = todayISO();
  const list = () => day.data()?.lessons ?? [];

  return (
    <div>
      <div class="mb-3 flex justify-center lg:justify-start">
        <PeriodNav
          label={date() === today ? `Сегодня, ${dayTitle(date())}` : dayTitle(date())}
          onPrev={() => setDate(addDays(date(), -1))}
          onNext={() => setDate(addDays(date(), 1))}
          onReset={() => setDate(today)}
          isCurrent={date() === today}
        />
      </div>
      <Show when={day.error()}>
        <ErrorState message={day.error()} onRetry={day.refresh} />
      </Show>
      <Busy on={day.changing()}>
        <Show when={day.loading() && !day.data()}>
          <SkeletonGrid count={3} />
        </Show>
        <Show when={day.data() && !list().length}>
          <EmptyState icon="calendar" title="Занятий нет" text="По расписанию групп в этот день уроков нет." />
        </Show>
        <div class={cn(cardList, cardListCols)}>
          <For each={list()}>
            {(l) => {
              const marked = () => l.marks.present + l.marks.late + l.marks.absent + l.marks.excused;
              return (
                <article {...cardItem()} style={{ 'flex-direction': 'column', 'align-items': 'stretch' }}>
                  <div class="flex items-start gap-2">
                    <div class="w-14 shrink-0 font-mono text-[18px] font-bold tabular-nums">{l.startsAt}</div>
                    <div class={itemMain}>
                      <div class={itemTitle}>{l.groupName}</div>
                      <div class={itemSub}>
                        {l.courseName}
                        {l.room ? ` · каб. ${l.room}` : ''} · {l.durationMin} мин
                        {l.teacherName ? ` · ${l.teacherName}` : ''}
                      </div>
                    </div>
                    <Show when={l.held} fallback={<Badge>{l.students} уч.</Badge>}>
                      <Badge tone="success">Отмечено</Badge>
                    </Show>
                  </div>
                  <Show when={l.held}>
                    <div class="text-[13px] text-muted-foreground">
                      Пришли {l.marks.present + l.marks.late} из {marked()}
                      {l.marks.absent ? ` · не пришли ${l.marks.absent}` : ''}
                      {l.marks.excused ? ` · уваж. ${l.marks.excused}` : ''}
                    </div>
                  </Show>
                  <Show when={date() <= today}>
                    <Button size="sm" tone={l.held ? 'secondary' : 'primary'} icon="check" onClick={() => setOpen(l)}>
                      {l.held ? 'Изменить отметку' : 'Отметить занятие'}
                    </Button>
                  </Show>
                </article>
              );
            }}
          </For>
        </div>
      </Busy>
      <Show when={open()}>
        {(o) => (
          <LessonSheet
            groupId={o().groupId}
            date={date()}
            canUnmark={props.canUnmark}
            onClose={() => setOpen(null)}
            onDone={() => {
              setOpen(null);
              void day.refresh();
            }}
          />
        )}
      </Show>
    </div>
  );
}
