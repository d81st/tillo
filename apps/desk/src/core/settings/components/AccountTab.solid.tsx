import { createSignal, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { setToken } from '../../../shared/api';
import { loginPath } from '../../../shared/brand.look';
import { ROLE_LABELS, initials, plural } from '../../../shared/format';
import { getTheme, setTheme, type Theme } from '../../../shared/theme';
import { password as passwordRule, required } from '../../../shared/validate';
import { userCard, userName } from '../../../app/shell';
import { useAuth } from '../../../solid/shared/auth';
import { useShell } from '../../../solid/shell';
import { useNavigate } from '../../../solid/shared/router';
import { Icon } from '../../../solid/shared/icons.solid';
import { Avatar, AvatarFallback, Card, CardTitle, Input } from '../../../solid/components/ui/parts.solid';
import { Button, Field, Segmented, formStack, kvGrid, useAction, useConfirm, useFormError } from '../../../solid/shared/ui';
import MyPayCard from '@modules/payroll/components/MyPayCard.solid';
import OwnerTelegramCard from './OwnerTelegramCard.solid';
import { rpc } from '../../../shared/rpc';

/**
 * Аккаунт (как AccountTab.tsx): кто вошёл и куда, выход, своя зарплата, итоги в Telegram, тема и смена пароля.
 * Две колонки — по ширине самого блока, а не экрана.
 */
export default function AccountTab() {
  const { user } = useAuth();
  const shell = useShell();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const [cur, setCur] = createSignal('');
  const [next, setNext] = createSignal('');
  const [theme, setThemeState] = createSignal<Theme>(getTheme());
  const form = useFormError(() => [
    ['currentPassword', required(cur(), 'Введите текущий пароль')],
    ['newPassword', passwordRule(next(), 'Новый пароль — минимум 8 символов') || (next() === cur() && 'Новый пароль должен отличаться от текущего')],
  ]);
  const notAdmin = () => user()?.role !== 'superadmin';
  const perms = () => user()?.permissions.length ?? 0;
  const mods = () => user()?.modules.length ?? 0;
  return (
    <div class="@container">
      <div class="flex flex-col gap-[14px] @min-[760px]:grid @min-[760px]:max-w-[1180px] @min-[760px]:grid-cols-2 @min-[760px]:items-start">
        <div class="flex flex-col gap-2.5">
          <Card>
            <div class={userCard}>
              <Avatar tone="solid" size="lg">
                <AvatarFallback>{initials(user()?.fullName || user()?.username || '?')}</AvatarFallback>
              </Avatar>
              <div class="min-w-0">
                <div class={userName}>{user()?.fullName || user()?.username}</div>
                <div class="text-muted-foreground">
                  {user()?.username} · {user() ? ROLE_LABELS[user()!.role] : ''}
                </div>
              </div>
            </div>
            <dl class={cn(kvGrid, 'mt-[14px]')}>
              <Show when={notAdmin()}>
                <dt>Бизнес</dt>
                <dd>{user()?.businessName ?? '—'}</dd>
              </Show>
              <dt>Логин</dt>
              <dd>{user()?.username}</dd>
              <Show when={notAdmin()}>
                <dt>Доступ</dt>
                <dd>
                  {perms()} {plural(perms(), 'право', 'права', 'прав')} · {mods()} {plural(mods(), 'модуль', 'модуля', 'модулей')}
                </dd>
              </Show>
            </dl>
            <Button
              tone="secondary"
              icon="logout"
              class="mt-[14px] w-full text-money-out"
              onClick={async () => {
                const c = await confirm({ title: 'Выйти из аккаунта?', confirmText: 'Выйти', danger: true });
                if (c.ok) {
                  await shell.logout();
                  navigate(loginPath(), { replace: true });
                }
              }}
            >
              Выйти из аккаунта
            </Button>
          </Card>
          {/* Своя зарплата — сотруднику; владельцу и администратору системы её здесь не считают */}
          <Show when={user() && user()!.role !== 'owner' && user()!.role !== 'superadmin'}>
            <MyPayCard />
          </Show>
          {/* Итоги дня в Telegram — тем, кто видит отчёты бизнеса */}
          <Show when={user() && notAdmin() && user()!.permissions.includes('reports.view')}>
            <OwnerTelegramCard />
          </Show>
          <Card class="flex flex-col gap-2.5">
            <CardTitle>
              <Icon name={theme() === 'dark' ? 'moon' : 'sun'} size={20} /> Оформление
            </CardTitle>
            <Segmented
              block
              value={theme()}
              onChange={(t) => {
                setTheme(t);
                setThemeState(t);
              }}
              options={[
                { value: 'dark', label: 'Тёмная' },
                { value: 'light', label: 'Светлая' },
              ]}
            />
            <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
              Тема запоминается на этом устройстве.
            </div>
          </Card>
        </div>
        <div class="flex flex-col gap-2.5">
          <Card class={formStack}>
            <CardTitle>
              <Icon name="lock" size={20} /> Смена пароля
            </CardTitle>
            <Field label="Текущий пароль" error={form.of('currentPassword')}>
              <Input type="password" value={cur()} autocomplete="current-password" onInput={(e) => setCur(e.currentTarget.value)} />
            </Field>
            <Field label="Новый пароль" hint="Минимум 8 символов" error={form.of('newPassword')}>
              <Input type="password" value={next()} autocomplete="new-password" onInput={(e) => setNext(e.currentTarget.value)} />
            </Field>
            <Button
              tone="primary"
              loading={pending()}
              onClick={async () => {
                if (!form.valid()) return;
                const r = await run(() => rpc.auth.changePassword({ currentPassword: cur(), newPassword: next() }), { success: 'Пароль изменён', onError: form.handle });
                if (r) {
                  setToken(r.token);
                  setCur('');
                  setNext('');
                  form.reset();
                }
              }}
            >
              Сменить пароль
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
}
