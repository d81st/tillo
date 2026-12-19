/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, ErrorState, Field, Sheet, SheetActions, Skeleton, useAction } from '../../../solid/shared/ui';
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
 * Отметка занятия (как LessonSheet.tsx): по умолчанию все «пришёл» — учитель меняет только отсутствующих.
 * Список учеников загружается один раз, без живых обновлений: чужая перемена не сотрёт отметки, которые сейчас ставят.
 */
export default function LessonSheet(props: { groupId: number; date: string; canUnmark?: boolean; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const sheet = createLiveQuery({ fetch: () => schoolApi.lessonSheet<Sheet_>(props.groupId, props.date), key: 'enrollmentId' });
  const [marks, setMarks] = createSignal<Record<number, Mark>>({});
  const [topic, setTopic] = createSignal('');

  // Отметки и тема — из первого ответа сервера; дальше их ставит человек
  let started = false;
  createEffect(
    on(sheet.data, (d) => {
      if (!d || started) return;
      started = true;
      setMarks(Object.fromEntries(d.roster.map((r) => [r.enrollmentId, r.status ?? 'present'])));
      setTopic(d.topic);
    }),
  );

  const s = () => sheet.data();
  const absent = () => Object.values(marks()).filter((m) => m === 'absent').length;
  const save = () =>
    run(
      () =>
        schoolApi.markAttendance<{ notified: number }>(props.groupId, {
          date: props.date,
          topic: topic(),
          marks: Object.entries(marks()).map(([id, status]) => ({ enrollmentId: Number(id), status })),
        }),
      { success: 'Занятие отмечено' },
    ).then((r) => {
      if (r) props.onDone();
    });
  const unmark = () => run(() => schoolApi.unmarkLesson(props.groupId, props.date), { success: 'Отметка снята' }).then((r) => r && props.onDone());

  return (
    <Sheet
      title={s() ? `${s()!.group.name} · ${dayTitle(props.date)}` : 'Занятие'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={s()?.held ? 'Сохранить' : 'Занятие проведено'} onPrimary={save} loading={pending()} disabled={!s() || !s()!.roster.length} />}
    >
      <Show when={sheet.error()}>
        <ErrorState message={sheet.error()} onRetry={sheet.refresh} />
      </Show>
      <Show when={!s() && !sheet.error()}>
        <Skeleton lines={5} />
      </Show>
      <Show when={s()}>
        {(d) => (
          <div class="flex flex-col gap-3">
            <div class="text-[13.5px] text-muted-foreground">
              {d().group.courseName} · {d().group.startsAt}
              {d().group.room ? ` · каб. ${d().group.room}` : ''}
              {d().group.teacherName ? ` · ${d().group.teacherName}` : ''}
              <Show when={d().offSchedule}>
                <div class="mt-1 text-amber-600">По расписанию в этот день занятия нет — отметка будет как перенос или дополнительное занятие.</div>
              </Show>
            </div>
            <Show when={!d().roster.length}>
              <div class="text-[14px] text-muted-foreground">В этот день в группе нет учеников.</div>
            </Show>
            <div class="flex flex-col divide-y divide-border rounded-md border border-border">
              <For each={d().roster}>
                {(r) => (
                  <div class="flex flex-wrap items-center gap-2 px-3 py-2">
                    <div class="min-w-0 flex-1 basis-full sm:basis-0">
                      <div class="truncate font-semibold">{r.name}</div>
                      <Show when={r.balance !== null && r.balance < 0}>
                        <div class="text-[12.5px] text-money-out">долг {formatUZS(-(r.balance ?? 0))}</div>
                      </Show>
                    </div>
                    <div class="flex flex-1 gap-1 sm:flex-none">
                      <For each={ORDER}>
                        {(m) => (
                          <button
                            type="button"
                            data-on={marks()[r.enrollmentId] === m}
                            onClick={() => setMarks((cur) => ({ ...cur, [r.enrollmentId]: m }))}
                            class={cn('min-h-10 lg:min-h-9 flex-1 rounded-md border border-border px-2.5 text-[13px] font-semibold text-muted-foreground transition-colors sm:flex-none', TONE[m])}
                          >
                            {MARKS[m].label}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </div>
            <Show when={absent() > 0}>
              <div class="text-[13px] text-muted-foreground">Не пришли: {absent()}. Родителям, которые подключили Telegram-бот, придёт сообщение.</div>
            </Show>
            <Field label="Тема занятия" hint="Можно не заполнять">
              <Input value={topic()} onInput={(e) => setTopic(e.currentTarget.value)} maxLength={200} placeholder="Present Perfect, упражнения 4–7" />
            </Field>
            <Show when={d().held && props.canUnmark}>
              <Button tone="ghost" size="sm" class="self-start text-money-out" disabled={pending()} onClick={() => void unmark()}>
                Снять отметку — занятия не было
              </Button>
            </Show>
          </div>
        )}
      </Show>
    </Sheet>
  );
}
