import { createSignal, For, onMount, Show } from 'solid-js';
import { get, post, put } from '../../shared/api';
import { useHall } from '../../shared/hall';
import type { Role, StaffView } from '../../shared/types';
import { Button, Card, cn, Field, Input, Note, Panel, Segmented, useAction, useToast } from '../../shared/ui';

/** Сотрудники кассы: администратор настраивает зал, кассир продаёт время и ведёт смену */

const ROLE: Record<Role, string> = { admin: 'администратор', operator: 'кассир' };

export function StaffTab() {
  const toast = useToast();
  const { me } = useHall();
  const [list, setList] = createSignal<StaffView[]>([]);
  const [editing, setEditing] = createSignal<StaffView | 'new' | null>(null);

  const load = () => get<StaffView[]>('/staff').then(setList).catch(toast.error);
  onMount(() => void load());

  return (
    <>
      <Card
        title="Сотрудники"
        class="max-w-3xl"
        action={
          <Button variant="primary" size="sm" onClick={() => setEditing('new')}>
            Добавить
          </Button>
        }
      >
        <ul class="divide-y divide-border">
          <For each={list()}>
            {(s) => (
              <li class="flex items-center gap-3 px-4 py-3">
                <div class="min-w-0 flex-1">
                  <div class={cn('truncate text-sm font-bold', !s.active && 'text-faint line-through')}>
                    {s.name}
                    <Show when={s.id === me.id}>
                      <span class="ml-2 text-[12px] font-medium text-muted no-underline">это вы</span>
                    </Show>
                  </div>
                  <div class="text-[12px] text-muted">
                    {s.login} · {ROLE[s.role]}
                    {s.cloud && ' · с сайта Tillo'}
                    {!s.active && (s.cloud ? ' · отключён на сайте' : ' · доступ закрыт')}
                  </div>
                </div>
                <Show
                  when={!s.cloud}
                  fallback={<span class="shrink-0 text-[12px] text-muted">правится на сайте</span>}
                >
                  <Button size="sm" onClick={() => setEditing(s)}>
                    Изменить
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <div class="border-t border-border px-4 py-3 text-[12.5px] text-muted">
          Владелец, администраторы и кассиры с сайта Tillo входят в кассу своим логином сайта — заводить их здесь не нужно.
          Первый вход — при интернете, дальше касса пускает и без него. Сменили пароль или отключили на сайте — касса узнает при обмене.
        </div>
      </Card>
      <Show when={editing()} keyed>
        {(e) => (
          <StaffPanel
            person={e === 'new' ? null : e}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void load();
            }}
          />
        )}
      </Show>
    </>
  );
}

function StaffPanel(props: { person: StaffView | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { me } = useHall();
  const { busy, run } = useAction();
  const person = props.person;
  const [name, setName] = createSignal(person?.name ?? '');
  const [login, setLogin] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [role, setRole] = createSignal<Role>(person?.role ?? 'operator');
  const [active, setActive] = createSignal(person?.active ?? true);
  const self = person?.id === me.id;
  const ok = () => !!name().trim() && (person ? password() === '' || password().length >= 6 : /^[a-zA-Z0-9_.-]{3,30}$/.test(login().trim()) && password().length >= 6);

  const save = () =>
    run(async () => {
      if (person) await put(`/staff/${person.id}`, { name: name(), role: role(), active: active(), ...(password() ? { password: password() } : {}) });
      else await post('/staff', { name: name(), login: login(), password: password(), role: role() });
      toast.ok(person ? 'Сохранено' : `${name().trim()} добавлен`);
      props.onSaved();
    });

  return (
    <Panel
      title={person ? person.name : 'Новый сотрудник'}
      subtitle={person ? `логин ${person.login}` : undefined}
      onClose={props.onClose}
      footer={
        <Button variant="primary" size="lg" class="w-full" disabled={!ok()} busy={busy()} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div class="space-y-4">
        <Field label="Имя" hint="Так сотрудник подписан в сменах и журнале">
          <Input value={name()} onValue={setName} maxLength={60} autofocus={!person} />
        </Field>
        <Show when={!person}>
          <Field label="Логин" hint="Латиница, цифры и _ . - — от 3 символов">
            <Input value={login()} onValue={setLogin} maxLength={30} autocapitalize="none" autocomplete="off" />
          </Field>
        </Show>
        <Field label={person ? 'Новый пароль' : 'Пароль'} hint={person ? 'Оставьте пустым, чтобы не менять. После смены сотрудник войдёт заново' : 'Минимум 6 символов'}>
          <Input type="password" value={password()} onValue={setPassword} maxLength={200} autocomplete="new-password" />
        </Field>
        <div>
          <div class="mb-1.5 text-[13px] font-medium text-muted">Роль</div>
          <Segmented
            value={role()}
            onChange={setRole}
            options={[
              { value: 'operator' as Role, label: 'Кассир' },
              { value: 'admin' as Role, label: 'Администратор' },
            ]}
          />
          <div class="mt-1.5 text-[13px] text-faint">{role() === 'admin' ? 'Всё, что кассир, плюс настройки: компьютеры, цены, пакеты, сотрудники.' : 'Продаёт время, ведёт смену, видит историю. Настройки закрыты.'}</div>
        </div>
        <Show when={person}>
          <label class="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
            <input type="checkbox" class="size-5 accent-[var(--accent)]" checked={active()} onChange={(e) => setActive(e.currentTarget.checked)} />
            <span class="text-sm font-semibold">Доступ в кассу открыт</span>
          </label>
        </Show>
        <Show when={self && (!active() || role() !== 'admin')}>
          <Note tone="warn">Вы меняете собственный доступ: после сохранения настройки для вас закроются.</Note>
        </Show>
      </div>
    </Panel>
  );
}
