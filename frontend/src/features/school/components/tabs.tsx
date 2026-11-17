import { useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { formatDate, formatPhone, formatUZS } from '../../../shared/format';
import { Badge, Button, EmptyState, ErrorState, Field, MoneyInput, SearchBox, Sheet, SheetActions, SkeletonGrid, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { scheduleText } from '../school.format';
import type { CourseView, Debtor, GroupView, StudentRow } from '../school.types';
import * as schoolApi from '../school.api';

/** Группы: расписание, учитель, заполненность */
export function GroupsTab({ groups, loading, error, onRetry, money, canManage, onOpen, onNew }: {
  groups: GroupView[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  money: boolean;
  canManage: boolean;
  onOpen: (g: GroupView) => void;
  onNew: () => void;
}) {
  return (
    <div>
      {error && <ErrorState message={error} onRetry={onRetry} />}
      {loading && !groups.length && <SkeletonGrid count={4} />}
      {!loading && !groups.length && (
        <EmptyState icon="users" title="Групп пока нет" text={canManage ? 'Сначала заведите курс (вкладка «Курсы»), потом группу: дни, время и учитель.' : 'Вам ещё не назначили группы.'} action={canManage ? <Button tone="primary" icon="plus" onClick={onNew}>Группа</Button> : undefined} />
      )}
      <div className={cn(cardList, cardListCols)}>
        {groups.map((g) => (
          <button key={g.id} type="button" {...cardItem()} onClick={() => onOpen(g)} style={{ textAlign: 'left' }}>
            <div className={itemMain}>
              <div className={itemTitle}>{g.name}</div>
              <div className={itemSub}>{g.courseName} · {scheduleText(g.days, g.startsAt, g.durationMin)}</div>
              <div className={itemSub}>
                {g.teacherName ?? 'учитель не назначен'}{g.room ? ` · каб. ${g.room}` : ''}{money ? ` · ${formatUZS(g.monthlyPrice)}/мес` : ''}
              </div>
            </div>
            <Badge tone={g.capacity && g.students >= g.capacity ? 'warning' : 'neutral'}>{g.students}{g.capacity ? `/${g.capacity}` : ''} уч.</Badge>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Ученики: поиск по имени и телефону (своему и родителя) */
export function StudentsTab({ onOpen }: { onOpen: (customerId: number) => void }) {
  const [q, setQ] = useState('');
  const list = usePolling(() => schoolApi.listStudents<StudentRow[]>(q), 0, [q]);
  return (
    <div>
      <SearchBox className="mb-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Имя, телефон ученика или родителя" />
      {list.error && <ErrorState message={list.error} onRetry={list.refresh} />}
      {list.loading && !list.data && <SkeletonGrid count={4} />}
      {list.data && !list.data.length && <EmptyState icon="user" title={q ? 'Никого не нашли' : 'Учеников пока нет'} text={q ? undefined : 'Ученика записывают в группу: откройте группу → «Записать ученика».'} />}
      <div className={cn(cardList, cardListCols)}>
        {(list.data ?? []).map((s) => (
          <button key={s.customerId} type="button" {...cardItem()} onClick={() => onOpen(s.customerId)} style={{ textAlign: 'left' }}>
            <div className={itemMain}>
              <div className={itemTitle}>{s.name}</div>
              <div className={itemSub}>{s.groups.filter((g) => !g.leftOn).map((g) => g.groupName).join(', ') || 'сейчас не учится'}</div>
              {(s.parentPhone || s.phone) && <div className={itemSub}>{s.parentPhone ? `родитель ${formatPhone(s.parentPhone)}` : formatPhone(s.phone)}</div>}
            </div>
            <b className={cn('tabular-nums', s.balance < 0 ? 'text-money-out' : s.balance > 0 ? 'text-money-in' : 'text-muted-foreground')}>{s.balance < 0 ? `−${formatUZS(-s.balance)}` : formatUZS(s.balance)}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Должники за обучение — кому позвонить: телефон родителя одной кнопкой */
export function DebtorsTab({ onOpen }: { onOpen: (customerId: number) => void }) {
  const list = usePolling(() => schoolApi.debtors<Debtor[]>(), 60000);
  const total = (list.data ?? []).reduce((s, d) => s + d.debt, 0);
  return (
    <div>
      {list.error && <ErrorState message={list.error} onRetry={list.refresh} />}
      {list.loading && !list.data && <SkeletonGrid count={3} />}
      {list.data && !list.data.length && <EmptyState icon="check" title="Должников нет" text="Все ученики оплатили обучение." />}
      {!!list.data?.length && <div className="mb-3 text-[14px] text-muted-foreground">Должны {list.data.length} · всего <b className="text-money-out">{formatUZS(total)}</b></div>}
      <div className={cn(cardList, cardListCols)}>
        {(list.data ?? []).map((d) => {
          const call = d.parentPhone || d.phone;
          return (
            <article key={d.enrollmentId} {...cardItem()}>
              <button type="button" className={cn(itemMain, 'text-left')} onClick={() => onOpen(d.customerId)}>
                <div className={itemTitle}>{d.name}</div>
                <div className={itemSub}>{d.groupName}{d.leftOn ? ' · ушёл' : ''}</div>
                <div className={itemSub}>{d.lastPaymentAt ? `последняя оплата ${formatDate(d.lastPaymentAt)}` : 'ещё не платил'}</div>
              </button>
              <div className="flex flex-col items-end gap-1">
                <b className="text-money-out tabular-nums">{formatUZS(d.debt)}</b>
                {call && <a className="text-[13px] font-semibold text-primary" href={`tel:${call}`}>{d.parentPhone ? 'Родителю' : 'Позвонить'}</a>}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

/** Курсы: что преподают и почём в месяц */
export function CoursesTab({ courses, onChanged }: { courses: CourseView[]; onChanged: () => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [edit, setEdit] = useState<CourseView | 'new' | null>(null);
  const archive = async (c: CourseView) => {
    const ok = await confirm({ title: `Убрать курс «${c.name}» в архив?`, message: 'Новые группы по нему создать будет нельзя.', confirmText: 'В архив' });
    if (ok.ok) run(() => schoolApi.archiveCourse(c.id, true), { success: 'Курс в архиве' }).then((r) => r && onChanged());
  };
  return (
    <div>
      <div className="mb-3"><Button tone="primary" icon="plus" onClick={() => setEdit('new')}>Курс</Button></div>
      {!courses.length && <EmptyState icon="book" title="Курсов пока нет" text="Курс — что преподают и цена в месяц: «Английский A1 — 400 000 сум»." />}
      <div className={cn(cardList, cardListCols)}>
        {courses.map((c) => (
          <article key={c.id} {...cardItem()} className={cn(cardItem().className, c.archived && 'opacity-60')}>
            <button type="button" className={cn(itemMain, 'text-left')} onClick={() => setEdit(c)}>
              <div className={itemTitle}>{c.name}</div>
              <div className={itemSub}>{formatUZS(c.monthlyPrice)} в месяц · групп: {c.groups}{c.archived ? ' · в архиве' : ''}</div>
              {c.description && <div className={itemSub}>{c.description}</div>}
            </button>
            {!c.archived && !c.groups && <Button size="sm" tone="ghost" disabled={pending} onClick={() => archive(c)}>В архив</Button>}
            {c.archived && <Button size="sm" tone="ghost" disabled={pending} onClick={() => run(() => schoolApi.archiveCourse(c.id, false), { success: 'Курс вернули' }).then((r) => r && onChanged())}>Вернуть</Button>}
          </article>
        ))}
      </div>
      {edit && <CourseForm course={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged(); }} />}
    </div>
  );
}

function CourseForm({ course, onClose, onDone }: { course?: CourseView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(course?.name ?? '');
  const [price, setPrice] = useState<number | null>(course?.monthlyPrice ?? null);
  const [description, setDescription] = useState(course?.description ?? '');
  const form = useFormError([['name', !name.trim() && 'Название курса'], ['monthlyPrice', price === null && 'Цена в месяц']]);
  const save = () => {
    if (!form.valid()) return;
    run(() => schoolApi.saveCourse(course?.id, { name: name.trim(), monthlyPrice: price ?? 0, description: description.trim() }), { success: 'Курс сохранён', onError: form.handle }).then((r) => r && onDone());
  };
  return (
    <Sheet title={course ? course.name : 'Новый курс'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={save} loading={pending} />}>
      <div className="flex flex-col gap-3">
        <Field label="Название *" error={form.of('name')}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Английский A1" /></Field>
        <Field label="Цена в месяц *" error={form.of('monthlyPrice')} hint="У группы может быть своя цена; ученику — скидка при записи"><MoneyInput value={price} onChange={setPrice} /></Field>
        <Field label="Описание"><Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="3 раза в неделю, 12 занятий в месяц" /></Field>
      </div>
    </Sheet>
  );
}
