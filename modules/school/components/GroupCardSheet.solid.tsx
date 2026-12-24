import { createSignal, For, Show } from 'solid-js';
import { formatPhone, formatUZS, todayISO } from '@/shared/format';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Busy, Badge, Button, ErrorState, PeriodNav, Sheet, Skeleton, useAction, useConfirm } from '@/solid/shared/ui';
import { cn } from '@/lib/utils';
import { MARKS, monthLabel, scheduleText, shiftMonth } from '../school.format';
import type { Mark } from '../school.types';
import LessonSheet from './LessonSheet.solid';
import { rpc } from '@/shared/rpc';

const CELL: Record<Mark, string> = { present: 'text-money-in', late: 'text-amber-600', absent: 'text-money-out font-bold', excused: 'text-muted-foreground' };

/**
 * Карточка группы (как GroupCardSheet.tsx): ученики с балансом и журнал посещаемости месяца. Живые данные: отметка
 * учителя с телефона и оплата на кассе видны в журнале сразу.
 */
export default function GroupCardSheet(props: {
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
  const [month, setMonth] = createSignal(todayISO().slice(0, 7));
  const card = createLiveQuery({ source: month, fetch: (m) => rpc.school.groups.card({ id: props.groupId, month: m }), topics: ['school'], key: 'enrollmentId' });
  const [lesson, setLesson] = createSignal<string | null>(null);
  const c = () => card.data();
  const today = todayISO();

  const archive = async () => {
    const ok = await confirm({ title: 'Закрыть группу?', message: 'Группа уйдёт в архив. Учеников в ней быть не должно.', confirmText: 'Закрыть', danger: true });
    if (!ok.ok) return;
    const r = await run(() => rpc.school.groups.archive({ id: props.groupId, archived: true }), { success: 'Группа закрыта' });
    if (r) {
      props.onChanged();
      props.onClose();
    }
  };

  return (
    <Sheet title={c()?.group.name ?? 'Группа'} onClose={props.onClose} wide>
      <Show when={card.error()}>
        <ErrorState message={card.error()} onRetry={card.refresh} />
      </Show>
      <Show when={!c() && !card.error()}>
        <Skeleton lines={6} />
      </Show>
      <Busy on={card.changing()} class="flex flex-col gap-3.5">
        <Show when={c()}>
          {(cd) => (
            <div class="flex flex-col gap-3">
              <div class="text-[14px] text-muted-foreground">
                {cd().group.courseName} · {scheduleText(cd().group.days, cd().group.startsAt, cd().group.durationMin)}
                {cd().group.room ? ` · каб. ${cd().group.room}` : ''}
                <br />
                {cd().group.teacherName ? `Учитель: ${cd().group.teacherName}` : 'Учитель не назначен'}
                {props.money && ` · ${formatUZS(cd().group.monthlyPrice)} в месяц`}
                {cd().group.capacity ? ` · мест ${cd().group.students}/${cd().group.capacity}` : ''}
              </div>
              <Show when={props.canManage}>
                <div class="flex flex-wrap gap-1.5">
                  <Button size="sm" tone="primary" icon="plus" onClick={() => props.onEnroll()}>
                    Записать ученика
                  </Button>
                  <Button size="sm" icon="edit" onClick={() => props.onEdit()}>
                    Изменить
                  </Button>
                  <Button size="sm" tone="ghost" disabled={pending()} onClick={() => archive()}>
                    Закрыть группу
                  </Button>
                </div>
              </Show>

              <PeriodNav unit="month" label={monthLabel(month())} onPrev={() => setMonth(shiftMonth(month(), -1))} onNext={() => setMonth(shiftMonth(month(), 1))} class="self-center" />

              <Show when={cd().students.length} fallback={<div class="text-[14px] text-muted-foreground">В этом месяце в группе нет учеников.</div>}>
                <div class="overflow-x-auto rounded-md border border-border">
                  <table class="w-full min-w-max border-collapse text-[13px]">
                    <thead>
                      <tr class="border-b border-border text-muted-foreground">
                        <th class="sticky left-0 z-10 bg-card px-2 py-1.5 text-left font-semibold">Ученик</th>
                        <For each={cd().dates}>
                          {(d) => (
                            <th class="px-1 py-1.5 text-center font-semibold">
                              <button
                                type="button"
                                disabled={d.date > today}
                                onClick={() => setLesson(d.date)}
                                class={cn('min-w-8 rounded px-1 tabular-nums', d.held ? 'bg-money-in/12 text-money-in' : 'hover:bg-surface-2', !d.scheduled && 'italic', d.date > today && 'opacity-40')}
                                title={d.held ? 'Занятие отмечено' : 'Отметить занятие'}
                              >
                                {Number(d.date.slice(8, 10))}
                              </button>
                            </th>
                          )}
                        </For>
                        <Show when={props.money}>
                          <th class="px-2 py-1.5 text-right font-semibold">Баланс</th>
                        </Show>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={cd().students}>
                        {(s) => (
                          <tr class="border-b border-border last:border-b-0">
                            <td class="sticky left-0 z-10 bg-card px-2 py-1.5">
                              <button type="button" class="text-left font-semibold hover:underline disabled:no-underline" disabled={!props.money} onClick={() => props.onStudent(s.customerId)}>
                                {s.name}
                              </button>
                              <Show when={s.leftOn}>
                                <div class="text-[11.5px] text-muted-foreground">
                                  ушёл {s.leftOn!.slice(8, 10)}.{s.leftOn!.slice(5, 7)}
                                </div>
                              </Show>
                              <Show when={props.money && s.parentPhone}>
                                <div class="text-[11.5px] text-muted-foreground">{formatPhone(s.parentPhone!)}</div>
                              </Show>
                            </td>
                            <For each={cd().dates}>
                              {(d) => {
                                const m = () => cd().marks[s.enrollmentId]?.[d.date];
                                return <td class={cn('px-1 py-1.5 text-center', m() && CELL[m()!])}>{m() ? MARKS[m()!].short : d.held ? '·' : ''}</td>;
                              }}
                            </For>
                            <Show when={props.money}>
                              <td class={cn('px-2 py-1.5 text-right tabular-nums', s.balance < 0 ? 'text-money-out' : s.balance > 0 ? 'text-money-in' : '')}>{s.balance === 0 ? '0' : formatUZS(s.balance)}</td>
                            </Show>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </Show>
              <div class="flex flex-wrap gap-2 text-[12px] text-muted-foreground">
                <span>Нажмите на число — отметить занятие.</span>
                <For each={['present', 'late', 'absent', 'excused'] as Mark[]}>
                  {(m) => (
                    <Badge tone={MARKS[m].tone}>
                      {MARKS[m].short} {MARKS[m].label.toLowerCase()}
                    </Badge>
                  )}
                </For>
              </div>
            </div>
          )}
        </Show>
      </Busy>
      <Show when={lesson()}>
        {(l) => (
          <LessonSheet
            groupId={props.groupId}
            date={l()}
            canUnmark={props.canManage}
            onClose={() => setLesson(null)}
            onDone={() => {
              setLesson(null);
              void card.refresh();
              props.onChanged();
            }}
          />
        )}
      </Show>
    </Sheet>
  );
}
