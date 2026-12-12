/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { formatPhone, formatUZS, todayISO } from '../../../shared/format';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Field, MoneyInput, SearchBox, Segmented, Sheet, SheetActions, formRow, useAction, useFormError } from '../../../solid/shared/ui';
import { cn } from '@/lib/utils';
import type { GroupView, StudentRow } from '../school.types';
import * as schoolApi from '../school.api';

/** Записать ученика в группу (как EnrollSheet.tsx): нового (с родителем) или уже известного центру */
export default function EnrollSheet(props: {
  groups: GroupView[];
  groupId?: number;
  /** Ученик уже выбран (из его карточки) */
  customer?: { customerId: number; name: string };
  onClose: () => void;
  onDone: (customerId: number) => void;
}) {
  const { run, pending } = useAction();
  const customer = props.customer;
  const [gid, setGid] = createSignal<number>(props.groupId ?? props.groups[0]?.id ?? 0);
  const [mode, setMode] = createSignal<'new' | 'known'>(customer ? 'known' : 'new');
  const [picked, setPicked] = createSignal<{ customerId: number; name: string } | null>(customer ?? null);
  const [q, setQ] = createSignal('');
  const [found, setFound] = createSignal<StudentRow[]>([]);
  const [name, setName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [parentName, setParentName] = createSignal('');
  const [parentPhone, setParentPhone] = createSignal('');
  const [joinedOn, setJoinedOn] = createSignal(todayISO());
  const [price, setPrice] = createSignal<number | null>(null);
  const group = () => props.groups.find((g) => g.id === gid());
  const form = useFormError(() => [
    ['groupId', !gid() && 'Выберите группу'],
    ['student', mode() === 'new' ? !name().trim() && 'Имя ученика' : !picked() && 'Выберите ученика'],
  ]);

  createEffect(
    on([q, mode], ([text, m]) => {
      if (m !== 'known' || customer || text.trim().length < 2) {
        setFound([]);
        return;
      }
      const t = setTimeout(() => schoolApi.listStudents<StudentRow[]>(text).then(setFound).catch(() => setFound([])), 250);
      onCleanup(() => clearTimeout(t));
    }),
  );

  const save = () => {
    if (!form.valid()) return;
    void run(
      () =>
        schoolApi.enroll<{ customerId: number }>({
          groupId: gid(),
          joinedOn: joinedOn(),
          monthlyPrice: price() ?? undefined,
          ...(mode() === 'known' && picked()
            ? { customerId: picked()!.customerId }
            : { student: { name: name().trim(), phone: phone(), parentName: parentName().trim(), parentPhone: parentPhone() } }),
        }),
      { success: 'Ученик записан', onError: form.handle },
    ).then((r) => r && props.onDone(r.customerId));
  };

  return (
    <Sheet title="Записать в группу" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Записать" onPrimary={save} loading={pending()} />}>
      <div class="flex flex-col gap-3">
        <Field label="Группа *" error={form.of('groupId')}>
          <NativeSelect onChange={(e) => setGid(Number(e.currentTarget.value))} disabled={!!props.groupId}>
            <For each={props.groups}>
              {(g) => (
                <option value={g.id} selected={gid() === g.id}>
                  {g.name} · {g.courseName}
                  {g.capacity ? ` (${g.students}/${g.capacity})` : ''}
                </option>
              )}
            </For>
          </NativeSelect>
        </Field>
        <Show when={!customer}>
          <Segmented
            block
            value={mode()}
            onChange={setMode}
            options={[
              { value: 'new', label: 'Новый ученик' },
              { value: 'known', label: 'Уже учится у нас' },
            ]}
          />
        </Show>
        <Show
          when={mode() === 'known'}
          fallback={
            <>
              <Field label="Имя ученика *" error={form.of('student')}>
                <Input value={name()} onInput={(e) => setName(e.currentTarget.value)} maxLength={100} placeholder="Азиз Каримов" />
              </Field>
              <Field label="Телефон ученика" hint="У ребёнка можно не заполнять">
                <Input value={phone()} onInput={(e) => setPhone(e.currentTarget.value)} inputMode="tel" placeholder="+998" />
              </Field>
              <div class={formRow}>
                <Field label="Родитель">
                  <Input value={parentName()} onInput={(e) => setParentName(e.currentTarget.value)} maxLength={100} placeholder="Дилноза" />
                </Field>
                <Field label="Телефон родителя">
                  <Input value={parentPhone()} onInput={(e) => setParentPhone(e.currentTarget.value)} inputMode="tel" placeholder="+998" />
                </Field>
              </div>
            </>
          }
        >
          <Show
            when={!customer}
            fallback={<div class="font-semibold">{customer!.name}</div>}
          >
            <Field label="Ученик *" error={form.of('student')}>
              <div class="flex flex-col gap-1.5">
                <SearchBox value={q()} onInput={(e) => setQ(e.currentTarget.value)} placeholder="Имя или телефон (свой или родителя)" />
                <For each={found()}>
                  {(s) => (
                    <button
                      type="button"
                      onClick={() => setPicked({ customerId: s.customerId, name: s.name })}
                      class={cn('rounded-md border border-border px-3 py-2 text-left', picked()?.customerId === s.customerId && 'border-primary bg-primary/10')}
                    >
                      <b>{s.name}</b>
                      <span class="block text-[12.5px] text-muted-foreground">
                        {[
                          s.groups
                            .filter((x) => !x.leftOn)
                            .map((x) => x.groupName)
                            .join(', '),
                          s.parentPhone && `родитель ${formatPhone(s.parentPhone)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Field>
          </Show>
        </Show>
        <Field label="С какого дня учится" hint="Пришёл посреди месяца — за этот месяц начислится доля занятий, которые он застал">
          <Input type="date" value={joinedOn()} onInput={(e) => setJoinedOn(e.currentTarget.value)} />
        </Field>
        <Field label="Цена в месяц" hint={group() ? `Пусто — цена группы: ${formatUZS(group()!.monthlyPrice)}. Меньше — это скидка ученику` : undefined}>
          <MoneyInput value={price()} onChange={setPrice} placeholder={group() ? String(group()!.monthlyPrice) : '0'} />
        </Field>
      </div>
    </Sheet>
  );
}
