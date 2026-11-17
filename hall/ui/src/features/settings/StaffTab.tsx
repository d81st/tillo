import { useCallback, useEffect, useState } from 'react';
import { get, post, put } from '../../shared/api';
import { useHall } from '../../shared/hall';
import type { Role, StaffView } from '../../shared/types';
import { Button, Card, cn, Field, Input, Note, Panel, Segmented, useAction, useToast } from '../../shared/ui';

/** Сотрудники кассы: администратор настраивает зал, кассир продаёт время и ведёт смену */

const ROLE: Record<Role, string> = { admin: 'администратор', operator: 'кассир' };

export function StaffTab() {
  const toast = useToast();
  const { me } = useHall();
  const [list, setList] = useState<StaffView[]>([]);
  const [editing, setEditing] = useState<StaffView | 'new' | null>(null);

  const load = useCallback(() => get<StaffView[]>('/staff').then(setList).catch(toast.error), [toast]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <Card
        title="Сотрудники"
        className="max-w-3xl"
        action={
          <Button variant="primary" size="sm" onClick={() => setEditing('new')}>
            Добавить
          </Button>
        }
      >
        <ul className="divide-y divide-border">
          {list.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className={cn('truncate text-sm font-bold', !s.active && 'text-faint line-through')}>
                  {s.name}
                  {s.id === me.id && <span className="ml-2 text-[12px] font-medium text-muted no-underline">это вы</span>}
                </div>
                <div className="text-[12px] text-muted">
                  {s.login} · {ROLE[s.role]}
                  {s.cloud && ' · с сайта Tillo'}
                  {!s.active && (s.cloud ? ' · отключён на сайте' : ' · доступ закрыт')}
                </div>
              </div>
              {s.cloud ? (
                <span className="shrink-0 text-[12px] text-muted">правится на сайте</span>
              ) : (
                <Button size="sm" onClick={() => setEditing(s)}>
                  Изменить
                </Button>
              )}
            </li>
          ))}
        </ul>
        <div className="border-t border-border px-4 py-3 text-[12.5px] text-muted">
          Владелец, администраторы и кассиры с сайта Tillo входят в кассу своим логином сайта — заводить их здесь не нужно.
          Первый вход — при интернете, дальше касса пускает и без него. Сменили пароль или отключили на сайте — касса узнает при обмене.
        </div>
      </Card>
      {editing && (
        <StaffPanel
          person={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </>
  );
}

function StaffPanel({ person, onClose, onSaved }: { person: StaffView | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { me } = useHall();
  const { busy, run } = useAction();
  const [name, setName] = useState(person?.name ?? '');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>(person?.role ?? 'operator');
  const [active, setActive] = useState(person?.active ?? true);
  const self = person?.id === me.id;
  const ok = !!name.trim() && (person ? password === '' || password.length >= 6 : /^[a-zA-Z0-9_.-]{3,30}$/.test(login.trim()) && password.length >= 6);

  const save = () =>
    run(async () => {
      if (person) await put(`/staff/${person.id}`, { name, role, active, ...(password ? { password } : {}) });
      else await post('/staff', { name, login, password, role });
      toast.ok(person ? 'Сохранено' : `${name.trim()} добавлен`);
      onSaved();
    });

  return (
    <Panel
      title={person ? person.name : 'Новый сотрудник'}
      subtitle={person ? `логин ${person.login}` : undefined}
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={!ok} busy={busy} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label="Имя" hint="Так сотрудник подписан в сменах и журнале">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus={!person} />
        </Field>
        {!person && (
          <Field label="Логин" hint="Латиница, цифры и _ . - — от 3 символов">
            <Input value={login} onChange={(e) => setLogin(e.target.value)} maxLength={30} autoCapitalize="none" autoComplete="off" />
          </Field>
        )}
        <Field label={person ? 'Новый пароль' : 'Пароль'} hint={person ? 'Оставьте пустым, чтобы не менять. После смены сотрудник войдёт заново' : 'Минимум 6 символов'}>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={200} autoComplete="new-password" />
        </Field>
        <div>
          <div className="mb-1.5 text-[13px] font-medium text-muted">Роль</div>
          <Segmented
            value={role}
            onChange={setRole}
            options={[
              { value: 'operator' as Role, label: 'Кассир' },
              { value: 'admin' as Role, label: 'Администратор' },
            ]}
          />
          <div className="mt-1.5 text-[13px] text-faint">{role === 'admin' ? 'Всё, что кассир, плюс настройки: компьютеры, цены, пакеты, сотрудники.' : 'Продаёт время, ведёт смену, видит историю. Настройки закрыты.'}</div>
        </div>
        {person && (
          <label className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
            <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span className="text-sm font-semibold">Доступ в кассу открыт</span>
          </label>
        )}
        {self && (!active || role !== 'admin') && <Note tone="warn">Вы меняете собственный доступ: после сохранения настройки для вас закроются.</Note>}
      </div>
    </Panel>
  );
}
