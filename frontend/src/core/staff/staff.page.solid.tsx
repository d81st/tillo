/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatAgo, formatUZS, initials, ROLE_LABELS } from '../../shared/format';
import type { Permission, Role } from '../../shared/types';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery } from '../../solid/shared/hooks';
import { usePageRefresh } from '../../solid/shared/summary';
import { Avatar, AvatarFallback } from '../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, ErrorState, Menu, Sheet, Skeleton, Toolbar, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, sectionTitle, useAction, useConfirm } from '../../solid/shared/ui';
import { PasswordSheet, StaffSheet } from './components/StaffSheet.solid';
import { STAFF_GROUPS } from './staff.perms';
import type { StaffUser } from './staff.types';
import * as staffApi from './staff.api';

interface Resp {
  users: StaffUser[];
  permissions: Permission[];
  presets: Record<Role, Permission[]>;
}
type Attachable = Array<{ accountId: number; username: string; fullName: string; business: string }>;

/**
 * Сотрудники по ролям: владелец, администраторы, кассиры, мастера, официанты и повара; отключённые — в конце.
 * Живые данные: сотрудник, добавленный или изменённый с другого устройства, и отметка «на смене» обновляются сами
 * (темы users и shifts).
 */
export default function StaffPage() {
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const data = createLiveQuery({ fetch: () => staffApi.listUsers<Resp>(), topics: ['users', 'shifts'] });
  usePageRefresh(data.refresh);
  const [edit, setEdit] = createSignal<StaffUser | 'new' | null>(null);
  const [pwdFor, setPwdFor] = createSignal<StaffUser | null>(null);
  const [attach, setAttach] = createSignal(false);
  // Владелец нескольких бизнесов: администраторы других его бизнесов, которых можно добавить сюда без пароля
  const attachable = createLiveQuery({
    source: () => me()?.role,
    fetch: (role) => (role === 'owner' ? staffApi.listAttachableAdmins<Attachable>() : Promise.resolve([] as Attachable)),
    topics: ['users'],
    key: 'accountId',
  });
  const d = () => data.data();

  const toggleActive = async (u: StaffUser) => {
    const name = u.fullName || u.username;
    const c = await confirm({
      title: u.isActive ? `Отключить «${name}»?` : `Включить «${name}»?`,
      message: u.isActive ? 'Сотрудник сразу потеряет доступ. История операций сохранится.' : undefined,
      confirmText: u.isActive ? 'Отключить' : 'Включить',
      danger: u.isActive,
    });
    if (!c.ok) return;
    const r = await run(() => staffApi.setActive(u.id, { isActive: !u.isActive }), { success: u.isActive ? 'Сотрудник отключён' : 'Сотрудник включён' });
    if (r) void data.refresh();
  };

  /** Карточка сотрудника: роль, смена, права, когда заходил; меню — права, пароль, отключить */
  const UserCard = (p: { u: StaffUser }) => {
    const u = p.u;
    const editable = () => u.role !== 'owner' || me()?.role === 'owner';
    return (
      <div {...cardItem()} style={{ opacity: u.isActive ? 1 : 0.6 }}>
        <Avatar>
          <AvatarFallback>{initials(u.fullName || u.username)}</AvatarFallback>
        </Avatar>
        <button type="button" class={itemMain} style={{ 'text-align': 'left' }} onClick={() => editable() && setEdit(u)}>
          <div class={itemTitle}>{u.fullName || u.username}</div>
          <div class={itemSub}>
            {u.username} · ID {u.id}
          </div>
          <div class="flex items-center gap-2 flex-wrap" style={{ gap: '6px', 'margin-top': '6px' }}>
            <Badge tone={u.role === 'owner' ? 'accent' : u.role === 'admin' ? 'info' : 'neutral'}>{ROLE_LABELS[u.role]}</Badge>
            <Show when={u.onShift}>
              <Badge tone="success">на смене</Badge>
            </Show>
            <Show when={!u.isActive}>
              <Badge tone="danger">отключён</Badge>
            </Show>
            <Show when={u.sharedLogin}>
              <Badge>общий вход</Badge>
            </Show>
            <Show when={u.customized}>
              <Badge tone="warning">права изменены</Badge>
            </Show>
            <Show when={u.permissions.includes('discount.apply') && u.role !== 'owner'}>
              <Badge>скидка до {u.discountLimitPct}%</Badge>
            </Show>
            <Show when={u.permissions.includes('debts.manage') && u.role !== 'owner' && u.writeoffLimit}>
              <Badge>списание до {formatUZS(u.writeoffLimit ?? 0)}</Badge>
            </Show>
          </div>
          <div class={itemSub} style={{ 'margin-top': '4px' }}>
            {u.lastSeenAt ? `активность ${formatAgo(Date.now() - new Date(u.lastSeenAt).getTime())}` : 'ещё не входил'}
          </div>
        </button>
        <Show when={editable() && u.id !== me()?.id}>
          <Menu
            label={u.fullName || u.username}
            items={[
              { label: 'Изменить права', icon: 'edit', onClick: () => setEdit(u) },
              // Общий вход из другого бизнеса: пароль человек меняет сам
              ...(u.sharedLogin ? [] : [{ label: 'Новый пароль', icon: 'lock' as const, onClick: () => setPwdFor(u) }]),
              { label: u.isActive ? 'Отключить' : 'Включить', icon: u.isActive ? 'lock' : 'check', danger: u.isActive, onClick: () => void toggleActive(u) },
            ]}
          />
        </Show>
      </div>
    );
  };

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={data.refresh}>
        <Show when={(attachable.data() ?? []).length > 0}>
          <Button tone="secondary" size="sm" icon="users" onClick={() => setAttach(true)}>
            Админ из другого бизнеса
          </Button>
        </Show>
        <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')} disabled={!d()}>
          Сотрудник
        </Button>
      </Toolbar>
      <Show when={data.error()}>
        <ErrorState message={data.error()} onRetry={data.refresh} />
      </Show>
      <Show when={!(data.loading() && !d())} fallback={<Skeleton lines={5} />}>
        <Show when={d() && d()!.users.length > 0} fallback={<EmptyState icon="users" title="Сотрудников нет" />}>
          <div class="flex flex-col gap-1">
            <For each={STAFF_GROUPS}>
              {(g) => {
                const list = () => d()!.users.filter((u) => (g.key === 'off' ? !u.isActive : u.isActive && g.roles.includes(u.role)));
                return (
                  <Show when={list().length}>
                    <section>
                      <div class={sectionTitle}>
                        {g.title} <span class="text-[13px] font-semibold tracking-normal text-muted-foreground normal-case">{list().length}</span>
                      </div>
                      <div class={cn(cardList, cardListCols)}>
                        <For each={list()}>{(u) => <UserCard u={u} />}</For>
                      </div>
                    </section>
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={attach()}>
        <Sheet title="Администратор из другого бизнеса" onClose={() => setAttach(false)}>
          <div class="text-[14px] text-muted-foreground">
            Человек станет администратором и здесь. Входит он тем же логином и переключается между бизнесами в шапке; права здесь настраиваются отдельно. Кассиру, мастеру, официанту и повару в
            каждом бизнесе заводят отдельный логин.
          </div>
          <div class={cardList}>
            <For each={attachable.data() ?? []}>
              {(a) => (
                <div {...cardItem()}>
                  <div class={itemMain}>
                    <div class={itemTitle}>{a.fullName || a.username}</div>
                    <div class={itemSub}>
                      {a.username} · администратор в «{a.business}»
                    </div>
                  </div>
                  <Button
                    tone="primary"
                    size="sm"
                    onClick={async () => {
                      const r = await run(() => staffApi.attachAdmin({ accountId: a.accountId }), { success: `${a.fullName || a.username} — администратор и здесь` });
                      if (r) {
                        setAttach(false);
                        void data.refresh();
                        void attachable.refresh();
                      }
                    }}
                  >
                    Добавить
                  </Button>
                </div>
              )}
            </For>
          </div>
        </Sheet>
      </Show>
      <Show when={edit() && d() ? edit() : null}>
        {(e) => (
          <StaffSheet
            u={e() === 'new' ? null : (e() as StaffUser)}
            presets={d()!.presets}
            onClose={() => setEdit(null)}
            onDone={() => {
              setEdit(null);
              void data.refresh();
            }}
          />
        )}
      </Show>
      <Show when={pwdFor()}>{(u) => <PasswordSheet u={u()} onClose={() => setPwdFor(null)} />}</Show>
    </div>
  );
}
