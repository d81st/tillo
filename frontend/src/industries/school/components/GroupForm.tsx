import { useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { formatUZS, todayISO } from '../../../shared/format';
import { Field, MoneyInput, Segmented, Sheet, SheetActions, formRow, useAction, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';
import { DAYS } from '../school.format';
import type { CourseView, GroupView, PayKind, Teacher } from '../school.types';
import * as schoolApi from '../school.api';

/** Группа: курс, учитель, дни и время, кабинет, своя цена, оплата учителю */
export default function GroupForm({ group, courses, onClose, onDone }: { group?: GroupView; courses: CourseView[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const teachers = usePolling(() => schoolApi.listTeachers<Teacher[]>(), 0);
  const active = courses.filter((c) => !c.archived || c.id === group?.courseId);
  const [courseId, setCourseId] = useState<number>(group?.courseId ?? active[0]?.id ?? 0);
  const [name, setName] = useState(group?.name ?? '');
  const [teacherId, setTeacherId] = useState<number | null>(group?.teacherId ?? null);
  const [room, setRoom] = useState(group?.room ?? '');
  const [days, setDays] = useState<number[]>(group?.days ?? [0, 2, 4]);
  const [startsAt, setStartsAt] = useState(group?.startsAt ?? '15:00');
  const [duration, setDuration] = useState(String(group?.durationMin ?? 90));
  const [ownPrice, setOwnPrice] = useState<number | null>(group?.ownPrice ?? null);
  const [capacity, setCapacity] = useState(group?.capacity ? String(group.capacity) : '');
  const [payKind, setPayKind] = useState<PayKind>(group?.payKind ?? 'none');
  const [payValue, setPayValue] = useState<number | null>(group?.payValue ?? null);
  const [startedOn, setStartedOn] = useState(group?.startedOn ?? todayISO());
  const course = active.find((c) => c.id === courseId);
  const form = useFormError([
    ['courseId', !courseId && 'Выберите курс'],
    ['name', !name.trim() && 'Название группы, например «IELTS вечер»'],
    ['days', !days.length && 'Выберите дни занятий'],
    ['payValue', payKind === 'percent' && (payValue ?? 0) > 100 && 'Процент — от 0 до 100'],
  ]);
  const toggleDay = (d: number) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()));

  const save = () => {
    if (!form.valid()) return;
    run(
      () =>
        schoolApi.saveGroup(group?.id, {
          courseId, name: name.trim(), teacherId, room: room.trim(), days, startsAt, durationMin: Number(duration) || 60,
          monthlyPrice: ownPrice, capacity: capacity ? Number(capacity) : null, payKind, payValue: payValue ?? 0, startedOn,
        }),
      { success: group ? 'Группа сохранена' : 'Группа создана', onError: form.handle },
    ).then((r) => r && onDone());
  };

  return (
    <Sheet title={group ? group.name : 'Новая группа'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} />}>
      <div className="flex flex-col gap-3">
        <Field label="Курс *" error={form.of('courseId')}>
          <NativeSelect value={String(courseId)} onChange={(e) => setCourseId(Number(e.target.value))}>
            {!active.length && <option value="0">Сначала добавьте курс</option>}
            {active.map((c) => <option key={c.id} value={c.id}>{c.name} · {formatUZS(c.monthlyPrice)}/мес</option>)}
          </NativeSelect>
        </Field>
        <Field label="Название группы *" error={form.of('name')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="IELTS вечер" />
        </Field>
        <Field label="Учитель" error={form.of('teacherId')} hint="Учитель — сотрудник с ролью «Учитель»: видит свои группы и отмечает занятия с телефона">
          <NativeSelect value={teacherId ? String(teacherId) : ''} onChange={(e) => setTeacherId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">— не назначен —</option>
            {(teachers.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Дни занятий *" error={form.of('days')}>
          {/* Неделя — одним рядом из семи равных клеток, не переносится на телефоне */}
          <div className="grid max-w-[420px] grid-cols-7 gap-1.5">
            {DAYS.map((label, d) => (
              <button
                key={d}
                type="button"
                onClick={() => toggleDay(d)}
                className={cn('min-h-10 min-w-0 rounded-md border border-border px-1 font-semibold', days.includes(d) ? 'border-primary bg-primary/12 text-primary' : 'text-muted-foreground')}
              >
                {label}
              </button>
            ))}
          </div>
        </Field>
        <div className={formRow}>
          <Field label="Начало"><Input type="time" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></Field>
          <Field label="Длится, мин"><Input value={duration} onChange={(e) => setDuration(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        </div>
        <div className={formRow}>
          <Field label="Кабинет" error={form.of('room')}><Input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={40} placeholder="2" /></Field>
          <Field label="Мест" hint="Пусто — без ограничения"><Input value={capacity} onChange={(e) => setCapacity(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
        </div>
        <Field label="Своя цена в месяц" hint={course ? `Пусто — цена курса: ${formatUZS(course.monthlyPrice)}` : undefined}>
          <MoneyInput value={ownPrice} onChange={setOwnPrice} placeholder={course ? String(course.monthlyPrice) : '0'} />
        </Field>
        <Field label="Начало занятий группы" hint="Начисления за месяц считаются по занятиям с этой даты">
          <Input type="date" value={startedOn} onChange={(e) => setStartedOn(e.target.value)} />
        </Field>
        <Field label="Оплата учителю" error={form.of('payValue')} hint={payKind === 'percent' ? 'Процент с оплат обучения этой группы за месяц' : payKind === 'lesson' ? 'Сумма за каждое отмеченное занятие' : 'Оклад или другое — в разделе «Зарплата»'}>
          <div className="flex flex-col gap-2">
            <Segmented block value={payKind} onChange={setPayKind} options={[{ value: 'none', label: 'Нет' }, { value: 'percent', label: 'Процент' }, { value: 'lesson', label: 'За занятие' }]} />
            {payKind !== 'none' && <MoneyInput value={payValue} onChange={setPayValue} placeholder={payKind === 'percent' ? '40' : '50000'} />}
          </div>
        </Field>
      </div>
    </Sheet>
  );
}
