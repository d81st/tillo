import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { setToken } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { ROLE_LABELS, initials, plural } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { getTheme, setTheme, type Theme } from '../../../shared/theme';
import { Button, Field, Segmented, formStack, useAction, useConfirm, useFormError, kvGrid } from '../../../shared/ui';
import { password as passwordRule, required } from '../../../shared/validate';
import { cn } from '@/lib/utils';
import { userCard, userName } from '../../../app/shell';
import { MyPayCard } from '../../payroll';
import OwnerTelegramCard from './OwnerTelegramCard';
import { Card, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { authApi } from '../../auth';

export default function AccountTab() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const form = useFormError([
    ['currentPassword', required(cur, 'Введите текущий пароль')],
    ['newPassword', passwordRule(next, 'Новый пароль — минимум 8 символов') || (next === cur && 'Новый пароль должен отличаться от текущего')],
  ]);
  return (
    // Две колонки — по ширине самого блока, а не экрана: в боковой панели (≈480 px) он идёт одной колонкой
    <div className="@container">
    <div className="flex flex-col gap-[14px] @min-[760px]:grid @min-[760px]:max-w-[1180px] @min-[760px]:grid-cols-2 @min-[760px]:items-start">
      <div className="flex flex-col gap-2.5">
      <Card>
        <div className={userCard}>
          <Avatar tone="solid" size="lg"><AvatarFallback>{initials(user?.fullName || user?.username || '?')}</AvatarFallback></Avatar>
          <div className="min-w-0">
            <div className={userName}>{user?.fullName || user?.username}</div>
            <div className="text-muted-foreground">{user?.username} · {user ? ROLE_LABELS[user.role] : ''}</div>
          </div>
        </div>
        <dl className={cn(kvGrid, 'mt-[14px]')}>
          {user?.role !== 'superadmin' && (
            <>
              <dt>Бизнес</dt>
              <dd>{user?.businessName ?? '—'}</dd>
            </>
          )}
          <dt>Логин</dt>
          <dd>{user?.username}</dd>
          {user?.role !== 'superadmin' && (
            <>
              <dt>Доступ</dt>
              <dd>
                {user?.permissions.length ?? 0} {plural(user?.permissions.length ?? 0, 'право', 'права', 'прав')} · {user?.modules.length ?? 0}{' '}
                {plural(user?.modules.length ?? 0, 'модуль', 'модуля', 'модулей')}
              </dd>
            </>
          )}
        </dl>
        <Button
          tone="secondary"
          icon="logout"
          className="mt-[14px] w-full text-money-out"
          onClick={async () => {
            const c = await confirm({ title: 'Выйти из аккаунта?', confirmText: 'Выйти', danger: true });
            if (c.ok) {
              await logout();
              navigate('/login', { replace: true });
            }
          }}
        >
          Выйти из аккаунта
        </Button>
      </Card>
      {/* Своя зарплата — сотруднику; владельцу и администратору системы её здесь не считают */}
      {user && user.role !== 'owner' && user.role !== 'superadmin' && <MyPayCard />}
      {/* Итоги дня в Telegram — тем, кто видит отчёты бизнеса */}
      {user && user.role !== 'superadmin' && user.permissions.includes('reports.view') && <OwnerTelegramCard />}
      <Card className="flex flex-col gap-2.5">
        <CardTitle>
          <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={20} /> Оформление
        </CardTitle>
        <Segmented
          block
          value={theme}
          onChange={(t) => {
            setTheme(t);
            setThemeState(t);
          }}
          options={[
            { value: 'dark', label: 'Тёмная' },
            { value: 'light', label: 'Светлая' },
          ]}
        />
        <div className="text-muted-foreground" style={{ fontSize: 13 }}>
          Тема запоминается на этом устройстве.
        </div>
      </Card>
      </div>
      <div className="flex flex-col gap-2.5">
      <Card className={formStack}>
        <CardTitle>
          <Icon name="lock" size={20} /> Смена пароля
        </CardTitle>
        <Field label="Текущий пароль" error={form.of('currentPassword')}>
          <Input type="password" value={cur} autoComplete="current-password" onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="Новый пароль" hint="Минимум 8 символов" error={form.of('newPassword')}>
          <Input type="password" value={next} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Button
          tone="primary"
          loading={pending}
          onClick={async () => {
            if (!form.valid()) return;
            const r = await run(() => authApi.changePassword<{ token: string }>({ currentPassword: cur, newPassword: next }), { success: 'Пароль изменён', onError: form.handle });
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
