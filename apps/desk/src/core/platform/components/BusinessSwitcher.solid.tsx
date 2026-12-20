import { createSignal, For, Match, Show, Switch } from 'solid-js';
import { useAuth } from '../../../solid/shared/auth';
import { useNavigate } from '../../../solid/shared/router';
import { Icon } from '../../../solid/shared/icons.solid';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../../shared/industry';
import { ROLE_LABELS } from '../../../shared/format';
import { required } from '../../../shared/validate';
import { Badge, Field, Sheet, SheetActions, useAction, useFormError, useToast } from '../../../solid/shared/ui';
import { Input } from '../../../solid/components/ui/parts.solid';
import type { Business, Industry } from '../../../shared/types';
import { cn } from '@/lib/utils';
import AddBusinessSheet from './AddBusinessSheet.solid';
import { rpc } from '../../../shared/rpc';

const industryIcon = (i: Industry) => INDUSTRIES.find((x) => x.value === i)?.icon ?? 'grid';
const row =
  'flex min-h-[60px] w-full items-center gap-3 rounded-md border border-border px-3 py-2 text-left disabled:opacity-50 enabled:active:bg-surface-2 enabled:hover:bg-surface-2';
const action = 'flex min-h-[52px] items-center gap-3 rounded-md px-3 text-left font-medium active:bg-surface-2 hover:bg-surface-2';

/**
 * Переключатель бизнесов: один вход — несколько бизнесов (разных отраслей или филиалов).
 * Выбор бизнеса выдаёт новые токены и открывает приложение заново — данные бизнесов не смешиваются.
 */
export default function BusinessSwitcher(props: { onClose: () => void }) {
  const { user, switchBusiness } = useAuth();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const [mode, setMode] = createSignal<'list' | 'add' | 'link'>('list');
  const list = () => user()?.businesses ?? [];
  const multi = () => list().length > 1;

  const pick = (b: Business) => {
    if (b.businessId === user()?.businessId) return props.onClose();
    void run(() => switchBusiness(b.businessId));
  };

  return (
    <Switch>
      <Match when={mode() === 'add'}>
        <AddBusinessSheet onClose={props.onClose} onBack={() => setMode('list')} />
      </Match>
      <Match when={mode() === 'link'}>
        <LinkLoginSheet onClose={props.onClose} onBack={() => setMode('list')} />
      </Match>
      <Match when={mode() === 'list'}>
        <Sheet title="Мои бизнесы" onClose={props.onClose} locked={pending()}>
          <div class="flex flex-col gap-2" role="list">
            <For each={list()}>
              {(b) => {
                const current = () => b.businessId === user()?.businessId;
                return (
                  <button
                    type="button"
                    role="listitem"
                    class={cn(row, current() && 'border-primary bg-[var(--accent-soft)]')}
                    onClick={() => pick(b)}
                    disabled={pending() || b.blocked}
                    aria-current={current() || undefined}
                  >
                    <span class={cn('grid size-10 shrink-0 place-items-center rounded-md', current() ? 'bg-primary text-white' : 'bg-surface-2 text-muted-foreground')}>
                      <Icon name={industryIcon(b.industry)} size={20} />
                    </span>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate font-semibold">{b.name}</span>
                      <span class="truncate text-[13px] text-muted-foreground">
                        {INDUSTRY_LABELS[b.industry] ?? b.industry} · {ROLE_LABELS[b.role]}
                      </span>
                    </span>
                    <Switch fallback={<Icon name="chevronRight" size={20} class="text-muted-foreground" />}>
                      <Match when={b.blocked}>
                        <Badge tone="danger">заблокирован</Badge>
                      </Match>
                      <Match when={current()}>
                        <Icon name="check" size={20} class="text-primary" />
                      </Match>
                    </Switch>
                  </button>
                );
              }}
            </For>
          </div>
          <div class="mt-3 flex flex-col gap-1 border-t border-border pt-2">
            <Show when={multi() && list().some((b) => b.canReports)}>
              <button
                type="button"
                class={action}
                onClick={() => {
                  props.onClose();
                  navigate('/businesses');
                }}
                disabled={pending()}
              >
                <Icon name="chart" size={20} /> Все мои бизнесы — сводка
              </button>
            </Show>
            <Show when={user()?.role === 'owner'}>
              <button type="button" class={action} onClick={() => setMode('add')} disabled={pending()}>
                <Icon name="plus" size={20} /> Добавить бизнес
              </button>
            </Show>
            {/* Один вход на несколько бизнесов — у владельца и администратора; у сотрудника в каждом бизнесе свой логин */}
            <Show when={user()?.role === 'owner' || user()?.role === 'admin'}>
              <button type="button" class={action} onClick={() => setMode('link')} disabled={pending()}>
                <Icon name="user" size={20} />
                <span class="flex flex-col leading-[1.25]">
                  Подключить другой вход
                  <small class="text-[12px] text-muted-foreground">Если в другом бизнесе вы тоже владелец или администратор</small>
                </span>
              </button>
            </Show>
          </div>
        </Sheet>
      </Match>
    </Switch>
  );
}

/** Подключить второй вход: его бизнесы переходят в этот аккаунт, старый логин перестаёт работать */
function LinkLoginSheet(props: { onClose: () => void; onBack: () => void }) {
  const { user, reloadUser } = useAuth();
  const toast = useToast();
  const { run, pending } = useAction();
  const [username, setUsername] = createSignal('');
  const [password, setPassword] = createSignal('');
  const form = useFormError(() => [
    ['username', required(username(), 'Введите логин')],
    ['password', required(password(), 'Введите пароль')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.account.link({ username: username().trim(), password: password() }), { onError: form.handle });
    if (!r) return;
    await reloadUser();
    toast.success(r.linked === 1 ? 'Бизнес подключён к этому входу' : `Подключено бизнесов: ${r.linked}`);
    props.onBack();
  }

  return (
    <Sheet
      title="Подключить другой вход"
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onBack} cancelText="Назад" primaryText="Подключить" onPrimary={submit} loading={pending()} />}
    >
      <div class="flex flex-col gap-3.5">
        <div class="text-[14px] text-muted-foreground">
          Введите логин и пароль, которыми вы входили в другой бизнес. После подключения он откроется отсюда, а вход будет один — <b class="text-foreground">{user()?.username}</b>. Старый
          логин работать перестанет.
        </div>
        <Field label="Логин другого входа" error={form.of('username')}>
          <Input type="text" value={username()} autocapitalize="none" autocorrect="off" autocomplete="off" onInput={(e) => setUsername(e.currentTarget.value)} />
        </Field>
        <Field label="Пароль" error={form.of('password')}>
          <Input type="password" value={password()} autocomplete="off" onInput={(e) => setPassword(e.currentTarget.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
