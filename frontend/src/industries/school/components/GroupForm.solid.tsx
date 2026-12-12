/** @jsxImportSource solid-js */
import { createSignal, For, Index, Show } from 'solid-js';
import { formatUZS, todayISO } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Field, MoneyInput, Segmented, Sheet, SheetActions, formRow, useAction, useFormError } from '../../../solid/shared/ui';
import { cn } from '@/lib/utils';
import { DAYS } from '../school.format';
import type { CourseView, GroupView, PayKind, Teacher } from '../school.types';
import * as schoolApi from '../school.api';

const digits = (set: (v: string) => void) => (e: InputEvent & { currentTarget: HTMLInputElement }) => {
  const v = e.currentTarget.value.replace(/\D/g, '');
  if (v !== e.currentTarget.value) e.currentTarget.value = v;
  set(v);
};

/** Группа (как GroupForm.tsx): курс, учитель, дни и время, кабинет, своя цена, оплата учителю */
export default function GroupForm(props: { group?: GroupView; courses: CourseView[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const group = props.group;
  const teachers = createLiveQuery({ fetch: () => schoolApi.listTeachers<Teacher[]>() });
  const active = props.courses.filter((c) => !c.archived || c.id === group?.courseId);
  const [courseId, setCourseId] = createSignal<number>(group?.courseId ?? active[0]?.id ?? 0);
  const [name, setName] = createSignal(group?.name ?? '');
  const [teacherId, setTeacherId] = createSignal<number | null>(group?.teacherId ?? null);
  const [room, setRoom] = createSignal(group?.room ?? '');
  const [days, setDays] = createSignal<number[]>(group?.days ? [...group.days] : [0, 2, 4]);
  const [startsAt, setStartsAt] = createSignal(group?.startsAt ?? '15:00');
  const [duration, setDuration] = createSignal(String(group?.durationMin ?? 90));
  const [ownPrice, setOwnPrice] = createSignal<number | null>(group?.ownPrice ?? null);
  const [capacity, setCapacity] = createSignal(group?.capacity ? String(group.capacity) : '');
  const [payKind, setPayKind] = createSignal<PayKind>(group?.payKind ?? 'none');
  const [payValue, setPayValue] = createSignal<number | null>(group?.payValue ?? null);
  const [startedOn, setStartedOn] = createSignal(group?.startedOn ?? todayISO());
  const course = () => active.find((c) => c.id === courseId());
  const form = useFormError(() => [
    ['courseId', !courseId() && 'Выберите курс'],
    ['name', !name().trim() && 'Название группы, например «IELTS вечер»'],
    ['days', !days().length && 'Выберите дни занятий'],
    ['payValue', payKind() === 'percent' && (payValue() ?? 0) > 100 && 'Процент — от 0 до 100'],
  ]);
  const toggleDay = (d: number) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()));

  const save = () => {
    if (!form.valid()) return;
    void run(
      () =>
        schoolApi.saveGroup(group?.id, {
          courseId: courseId(),
          name: name().trim(),
          teacherId: teacherId(),
          room: room().trim(),
          days: days(),
          startsAt: startsAt(),
          durationMin: Number(duration()) || 60,
          monthlyPrice: ownPrice(),
          capacity: capacity() ? Number(capacity()) : null,
          payKind: payKind(),
          payValue: payValue() ?? 0,
          startedOn: startedOn(),
        }),
      { success: group ? 'Группа сохранена' : 'Группа создана', onError: form.handle },
    ).then((r) => r && props.onDone());
  };

  return (
    <Sheet title={group ? group.name : 'Новая группа'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={save} loading={pending()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Курс *" error={form.of('courseId')}>
          <NativeSelect onChange={(e) => setCourseId(Number(e.currentTarget.value))}>
            <Show when={!active.length}>
              <option value="0">Сначала добавьте курс</option>
            </Show>
            <For each={active}>
              {(c) => (
                <option value={c.id} selected={courseId() === c.id}>
                  {c.name} · {formatUZS(c.monthlyPrice)}/мес
                </option>
              )}
            </For>
          </NativeSelect>
        </Field>
        <Field label="Название группы *" error={form.of('name')}>
          <Input value={name()} onInput={(e) => setName(e.currentTarget.value)} maxLength={80} placeholder="IELTS вечер" />
        </Field>
        <Field label="Учитель" error={form.of('teacherId')} hint="Учитель — сотрудник с ролью «Учитель»: видит свои группы и отмечает занятия с телефона">
          <NativeSelect onChange={(e) => setTeacherId(e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
            <option value="" selected={!teacherId()}>
              — не назначен —
            </option>
            <For each={teachers.data() ?? []}>
              {(t) => (
                <option value={t.id} selected={teacherId() === t.id}>
                  {t.name}
                </option>
              )}
            </For>
          </NativeSelect>
        </Field>
        <Field label="Дни занятий *" error={form.of('days')}>
          {/* Неделя — одним рядом из семи равных клеток, не переносится на телефоне */}
          <div class="grid max-w-[420px] grid-cols-7 gap-1.5">
            <Index each={DAYS}>
              {(label, d) => (
                <button
                  type="button"
                  onClick={() => toggleDay(d)}
                  class={cn('min-h-10 min-w-0 rounded-md border border-border px-1 font-semibold', days().includes(d) ? 'border-primary bg-primary/12 text-primary' : 'text-muted-foreground')}
                >
                  {label()}
                </button>
              )}
            </Index>
          </div>
        </Field>
        <div class={formRow}>
          <Field label="Начало">
            <Input type="time" value={startsAt()} onInput={(e) => setStartsAt(e.currentTarget.value)} />
          </Field>
          <Field label="Длится, мин">
            <Input value={duration()} onInput={digits(setDuration)} inputMode="numeric" />
          </Field>
        </div>
        <div class={formRow}>
          <Field label="Кабинет" error={form.of('room')}>
            <Input value={room()} onInput={(e) => setRoom(e.currentTarget.value)} maxLength={40} placeholder="2" />
          </Field>
          <Field label="Мест" hint="Пусто — без ограничения">
            <Input value={capacity()} onInput={digits(setCapacity)} inputMode="numeric" />
          </Field>
        </div>
        <Field label="Своя цена в месяц" hint={course() ? `Пусто — цена курса: ${formatUZS(course()!.monthlyPrice)}` : undefined}>
          <MoneyInput value={ownPrice()} onChange={setOwnPrice} placeholder={course() ? String(course()!.monthlyPrice) : '0'} />
        </Field>
        <Field label="Начало занятий группы" hint="Начисления за месяц считаются по занятиям с этой даты">
          <Input type="date" value={startedOn()} onInput={(e) => setStartedOn(e.currentTarget.value)} />
        </Field>
        <Field
          label="Оплата учителю"
          error={form.of('payValue')}
          hint={payKind() === 'percent' ? 'Процент с оплат обучения этой группы за месяц' : payKind() === 'lesson' ? 'Сумма за каждое отмеченное занятие' : 'Оклад или другое — в разделе «Зарплата»'}
        >
          <div class="flex flex-col gap-2">
            <Segmented
              block
              value={payKind()}
              onChange={setPayKind}
              options={[
                { value: 'none', label: 'Нет' },
                { value: 'percent', label: 'Процент' },
                { value: 'lesson', label: 'За занятие' },
              ]}
            />
            <Show when={payKind() !== 'none'}>
              <MoneyInput value={payValue()} onChange={setPayValue} placeholder={payKind() === 'percent' ? '40' : '50000'} />
            </Show>
          </div>
        </Field>
      </div>
    </Sheet>
  );
}
