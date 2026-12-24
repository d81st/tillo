import { createSignal, For, Show } from 'solid-js';
import { formatDate, formatPhone, formatUZS } from '@/shared/format';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Input } from '@/solid/components/ui/parts.solid';
import { Busy, Badge, Button, EmptyState, ErrorState, Field, MoneyInput, SearchBox, Sheet, SheetActions, SkeletonGrid, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, useAction, useConfirm, useFormError } from '@/solid/shared/ui';
import { cn } from '@/lib/utils';
import { scheduleText } from '../school.format';
import type { CourseView, GroupView } from '../school.types';
import { rpc } from '@/shared/rpc';

/** Группы: расписание, учитель, заполненность */
export function GroupsTab(props: { groups: GroupView[]; loading: boolean; error: string; onRetry: () => void; money: boolean; canManage: boolean; onOpen: (g: GroupView) => void; onNew: () => void }) {
  return (
    <div>
      <Show when={props.error}>
        <ErrorState message={props.error} onRetry={props.onRetry} />
      </Show>
      <Show when={props.loading && !props.groups.length}>
        <SkeletonGrid count={4} />
      </Show>
      <Show when={!props.loading && !props.groups.length}>
        <EmptyState
          icon="users"
          title="Групп пока нет"
          text={props.canManage ? 'Сначала заведите курс (вкладка «Курсы»), потом группу: дни, время и учитель.' : 'Вам ещё не назначили группы.'}
          action={
            props.canManage ? (
              <Button tone="primary" icon="plus" onClick={() => props.onNew()}>
                Группа
              </Button>
            ) : undefined
          }
        />
      </Show>
      <div class={cn(cardList, cardListCols)}>
        <For each={props.groups}>
          {(g) => (
            <button type="button" {...cardItem()} onClick={() => props.onOpen(g)} style={{ 'text-align': 'left' }}>
              <div class={itemMain}>
                <div class={itemTitle}>{g.name}</div>
                <div class={itemSub}>
                  {g.courseName} · {scheduleText(g.days, g.startsAt, g.durationMin)}
                </div>
                <div class={itemSub}>
                  {g.teacherName ?? 'учитель не назначен'}
                  {g.room ? ` · каб. ${g.room}` : ''}
                  {props.money ? ` · ${formatUZS(g.monthlyPrice)}/мес` : ''}
                </div>
              </div>
              <Badge tone={g.capacity && g.students >= g.capacity ? 'warning' : 'neutral'}>
                {g.students}
                {g.capacity ? `/${g.capacity}` : ''} уч.
              </Badge>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

/** Ученики: поиск по имени и телефону (своему и родителя) */
export function StudentsTab(props: { rev: number; onOpen: (customerId: number) => void }) {
  const [q, setQ] = createSignal('');
  const list = createLiveQuery({ source: () => [q(), props.rev] as const, fetch: ([text]) => rpc.school.students.list({ q: text.trim() || undefined }), topics: ['school'], key: 'customerId' });
  return (
    <div>
      <SearchBox class="mb-3" value={q()} onInput={(e) => setQ(e.currentTarget.value)} placeholder="Имя, телефон ученика или родителя" />
      <Show when={list.error()}>
        <ErrorState message={list.error()} onRetry={list.refresh} />
      </Show>
      <Busy on={list.changing()}>
        <Show when={list.loading() && !list.data()}>
          <SkeletonGrid count={4} />
        </Show>
        <Show when={list.data() && !list.data()!.length}>
          <EmptyState icon="user" title={q() ? 'Никого не нашли' : 'Учеников пока нет'} text={q() ? undefined : 'Ученика записывают в группу: откройте группу → «Записать ученика».'} />
        </Show>
        <div class={cn(cardList, cardListCols)}>
          <For each={list.data() ?? []}>
            {(s) => (
              <button type="button" {...cardItem()} onClick={() => props.onOpen(s.customerId)} style={{ 'text-align': 'left' }}>
                <div class={itemMain}>
                  <div class={itemTitle}>{s.name}</div>
                  <div class={itemSub}>
                    {s.groups
                      .filter((g) => !g.leftOn)
                      .map((g) => g.groupName)
                      .join(', ') || 'сейчас не учится'}
                  </div>
                  <Show when={s.parentPhone || s.phone}>
                    <div class={itemSub}>{s.parentPhone ? `родитель ${formatPhone(s.parentPhone)}` : formatPhone(s.phone)}</div>
                  </Show>
                </div>
                <b class={cn('tabular-nums', s.balance < 0 ? 'text-money-out' : s.balance > 0 ? 'text-money-in' : 'text-muted-foreground')}>{s.balance < 0 ? `−${formatUZS(-s.balance)}` : formatUZS(s.balance)}</b>
              </button>
            )}
          </For>
        </div>
      </Busy>
    </div>
  );
}

/** Должники за обучение — кому позвонить: телефон родителя одной кнопкой */
export function DebtorsTab(props: { rev: number; onOpen: (customerId: number) => void }) {
  const list = createLiveQuery({ source: () => props.rev, fetch: () => rpc.school.students.debtors(), topics: ['school'], pollMs: 60000, key: 'enrollmentId' });
  const total = () => (list.data() ?? []).reduce((s, d) => s + d.debt, 0);
  return (
    <div>
      <Show when={list.error()}>
        <ErrorState message={list.error()} onRetry={list.refresh} />
      </Show>
      <Show when={list.loading() && !list.data()}>
        <SkeletonGrid count={3} />
      </Show>
      <Show when={list.data() && !list.data()!.length}>
        <EmptyState icon="check" title="Должников нет" text="Все ученики оплатили обучение." />
      </Show>
      <Show when={list.data()?.length}>
        <div class="mb-3 text-[14px] text-muted-foreground">
          Должны {list.data()!.length} · всего <b class="text-money-out">{formatUZS(total())}</b>
        </div>
      </Show>
      <div class={cn(cardList, cardListCols)}>
        <For each={list.data() ?? []}>
          {(d) => {
            const call = () => d.parentPhone || d.phone;
            return (
              <article {...cardItem()}>
                <button type="button" class={cn(itemMain, 'text-left')} onClick={() => props.onOpen(d.customerId)}>
                  <div class={itemTitle}>{d.name}</div>
                  <div class={itemSub}>
                    {d.groupName}
                    {d.leftOn ? ' · ушёл' : ''}
                  </div>
                  <div class={itemSub}>{d.lastPaymentAt ? `последняя оплата ${formatDate(d.lastPaymentAt)}` : 'ещё не платил'}</div>
                </button>
                <div class="flex flex-col items-end gap-1">
                  <b class="text-money-out tabular-nums">{formatUZS(d.debt)}</b>
                  <Show when={call()}>
                    <a class="text-[13px] font-semibold text-primary" href={`tel:${call()}`}>
                      {d.parentPhone ? 'Родителю' : 'Позвонить'}
                    </a>
                  </Show>
                </div>
              </article>
            );
          }}
        </For>
      </div>
    </div>
  );
}

/** Курсы: что преподают и почём в месяц */
export function CoursesTab(props: { courses: CourseView[]; onChanged: () => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [edit, setEdit] = createSignal<CourseView | 'new' | null>(null);
  const archive = async (c: CourseView) => {
    const ok = await confirm({ title: `Убрать курс «${c.name}» в архив?`, message: 'Новые группы по нему создать будет нельзя.', confirmText: 'В архив' });
    if (ok.ok) void run(() => rpc.school.courses.archive({ id: c.id, archived: true }), { success: 'Курс в архиве' }).then((r) => r && props.onChanged());
  };
  return (
    <div>
      <div class="mb-3">
        <Button tone="primary" icon="plus" onClick={() => setEdit('new')}>
          Курс
        </Button>
      </div>
      <Show when={!props.courses.length}>
        <EmptyState icon="book" title="Курсов пока нет" text="Курс — что преподают и цена в месяц: «Английский A1 — 400 000 сум»." />
      </Show>
      <div class={cn(cardList, cardListCols)}>
        <For each={props.courses}>
          {(c) => (
            <article {...cardItem({ className: c.archived ? 'opacity-60' : undefined })}>
              <button type="button" class={cn(itemMain, 'text-left')} onClick={() => setEdit(c)}>
                <div class={itemTitle}>{c.name}</div>
                <div class={itemSub}>
                  {formatUZS(c.monthlyPrice)} в месяц · групп: {c.groups}
                  {c.archived ? ' · в архиве' : ''}
                </div>
                <Show when={c.description}>
                  <div class={itemSub}>{c.description}</div>
                </Show>
              </button>
              <Show when={!c.archived && !c.groups}>
                <Button size="sm" tone="ghost" disabled={pending()} onClick={() => archive(c)}>
                  В архив
                </Button>
              </Show>
              <Show when={c.archived}>
                <Button size="sm" tone="ghost" disabled={pending()} onClick={() => run(() => rpc.school.courses.archive({ id: c.id, archived: false }), { success: 'Курс вернули' }).then((r) => r && props.onChanged())}>
                  Вернуть
                </Button>
              </Show>
            </article>
          )}
        </For>
      </div>
      <Show when={edit()}>
        {(e) => (
          <CourseForm
            course={e() === 'new' ? undefined : (e() as CourseView)}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              props.onChanged();
            }}
          />
        )}
      </Show>
    </div>
  );
}

function CourseForm(props: { course?: CourseView; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const course = props.course;
  const [name, setName] = createSignal(course?.name ?? '');
  const [price, setPrice] = createSignal<number | null>(course?.monthlyPrice ?? null);
  const [description, setDescription] = createSignal(course?.description ?? '');
  const form = useFormError(() => [
    ['name', !name().trim() && 'Название курса'],
    ['monthlyPrice', price() === null && 'Цена в месяц'],
  ]);
  const save = () => {
    if (!form.valid()) return;
    void run(() => rpc.school.courses.save({ id: course?.id, name: name().trim(), monthlyPrice: price() ?? 0, description: description().trim() }), { success: 'Курс сохранён', onError: form.handle }).then(
      (r) => r && props.onDone(),
    );
  };
  return (
    <Sheet title={course ? course.name : 'Новый курс'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={save} loading={pending()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Название *" error={form.of('name')}>
          <Input value={name()} onInput={(e) => setName(e.currentTarget.value)} maxLength={80} placeholder="Английский A1" />
        </Field>
        <Field label="Цена в месяц *" error={form.of('monthlyPrice')} hint="У группы может быть своя цена; ученику — скидка при записи">
          <MoneyInput value={price()} onChange={setPrice} />
        </Field>
        <Field label="Описание">
          <Input value={description()} onInput={(e) => setDescription(e.currentTarget.value)} maxLength={300} placeholder="3 раза в неделю, 12 занятий в месяц" />
        </Field>
      </div>
    </Sheet>
  );
}
