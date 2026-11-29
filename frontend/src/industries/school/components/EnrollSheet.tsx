import { useEffect, useState } from 'react';
import { formatPhone, formatUZS, todayISO } from '../../../shared/format';
import { Field, MoneyInput, SearchBox, Segmented, Sheet, SheetActions, formRow, useAction, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';
import type { GroupView, StudentRow } from '../school.types';
import * as schoolApi from '../school.api';

/** Записать ученика в группу: нового (с родителем) или уже известного центру */
export default function EnrollSheet({ groups, groupId, customer, onClose, onDone }: {
  groups: GroupView[];
  groupId?: number;
  /** Ученик уже выбран (из его карточки) */
  customer?: { customerId: number; name: string };
  onClose: () => void;
  onDone: (customerId: number) => void;
}) {
  const { run, pending } = useAction();
  const [gid, setGid] = useState<number>(groupId ?? groups[0]?.id ?? 0);
  const [mode, setMode] = useState<'new' | 'known'>(customer ? 'known' : 'new');
  const [picked, setPicked] = useState<{ customerId: number; name: string } | null>(customer ?? null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<StudentRow[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [joinedOn, setJoinedOn] = useState(todayISO());
  const [price, setPrice] = useState<number | null>(null);
  const group = groups.find((g) => g.id === gid);
  const form = useFormError([
    ['groupId', !gid && 'Выберите группу'],
    ['student', mode === 'new' ? !name.trim() && 'Имя ученика' : !picked && 'Выберите ученика'],
  ]);

  useEffect(() => {
    if (mode !== 'known' || customer || q.trim().length < 2) {
      setFound([]);
      return;
    }
    const t = setTimeout(() => schoolApi.listStudents<StudentRow[]>(q).then(setFound).catch(() => setFound([])), 250);
    return () => clearTimeout(t);
  }, [q, mode, customer]);

  const save = () => {
    if (!form.valid()) return;
    run(
      () =>
        schoolApi.enroll<{ customerId: number }>({
          groupId: gid,
          joinedOn,
          monthlyPrice: price ?? undefined,
          ...(mode === 'known' && picked ? { customerId: picked.customerId } : { student: { name: name.trim(), phone, parentName: parentName.trim(), parentPhone } }),
        }),
      { success: 'Ученик записан', onError: form.handle },
    ).then((r) => r && onDone(r.customerId));
  };

  return (
    <Sheet title="Записать в группу" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Записать" onPrimary={save} loading={pending} />}>
      <div className="flex flex-col gap-3">
        <Field label="Группа *" error={form.of('groupId')}>
          <NativeSelect value={String(gid)} onChange={(e) => setGid(Number(e.target.value))} disabled={!!groupId}>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} · {g.courseName}{g.capacity ? ` (${g.students}/${g.capacity})` : ''}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {!customer && <Segmented block value={mode} onChange={setMode} options={[{ value: 'new', label: 'Новый ученик' }, { value: 'known', label: 'Уже учится у нас' }]} />}
        {mode === 'known' ? (
          customer ? (
            <div className="font-semibold">{customer.name}</div>
          ) : (
            <Field label="Ученик *" error={form.of('student')}>
              <div className="flex flex-col gap-1.5">
                <SearchBox value={q} onChange={(e) => setQ(e.target.value)} placeholder="Имя или телефон (свой или родителя)" />
                {found.map((s) => (
                  <button
                    key={s.customerId}
                    type="button"
                    onClick={() => setPicked({ customerId: s.customerId, name: s.name })}
                    className={cn('rounded-md border border-border px-3 py-2 text-left', picked?.customerId === s.customerId && 'border-primary bg-primary/10')}
                  >
                    <b>{s.name}</b>
                    <span className="block text-[12.5px] text-muted-foreground">
                      {[s.groups.filter((x) => !x.leftOn).map((x) => x.groupName).join(', '), s.parentPhone && `родитель ${formatPhone(s.parentPhone)}`].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                ))}
              </div>
            </Field>
          )
        ) : (
          <>
            <Field label="Имя ученика *" error={form.of('student')}>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Азиз Каримов" />
            </Field>
            <Field label="Телефон ученика" hint="У ребёнка можно не заполнять">
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+998" />
            </Field>
            <div className={formRow}>
              <Field label="Родитель"><Input value={parentName} onChange={(e) => setParentName(e.target.value)} maxLength={100} placeholder="Дилноза" /></Field>
              <Field label="Телефон родителя"><Input value={parentPhone} onChange={(e) => setParentPhone(e.target.value)} inputMode="tel" placeholder="+998" /></Field>
            </div>
          </>
        )}
        <Field label="С какого дня учится" hint="Пришёл посреди месяца — за этот месяц начислится доля занятий, которые он застал">
          <Input type="date" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
        </Field>
        <Field label="Цена в месяц" hint={group ? `Пусто — цена группы: ${formatUZS(group.monthlyPrice)}. Меньше — это скидка ученику` : undefined}>
          <MoneyInput value={price} onChange={setPrice} placeholder={group ? String(group.monthlyPrice) : '0'} />
        </Field>
      </div>
    </Sheet>
  );
}
