import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { ROLE_LABELS, initials, plural } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { getTheme, setTheme, type Theme } from '../../shared/theme';
import { Button, Field, Segmented, avatarLg, formStack, useAction, useConfirm, useFormError, card, kvGrid, cardTitle } from '../../shared/ui';
import { password as passwordRule, required } from '../../shared/validate';
import { cn } from '@/lib/utils';
import { userCard, userName } from '../../components/shell';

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
    <div className="flex flex-col gap-[14px] lg:grid lg:max-w-[1180px] lg:grid-cols-2 lg:items-start">
      <div className="flex flex-col gap-2.5">
      <div className={card}>
        <div className={userCard}>
          <div className={avatarLg}>{initials(user?.fullName || user?.username || '?')}</div>
          <div>
            <div className={userName}>{user?.fullName || user?.username}</div>
            <div className="text-muted-foreground">{user?.username} · {user ? ROLE_LABELS[user.role] : ''}</div>
          </div>
        </div>
        <dl className={cn(kvGrid, 'mt-[14px]')}>
          <dt>Клуб</dt>
          <dd>{user?.clubName ?? '—'}</dd>
          <dt>Логин</dt>
          <dd>{user?.username}</dd>
          <dt>Доступ</dt>
          <dd>
            {user?.permissions.length ?? 0} {plural(user?.permissions.length ?? 0, 'право', 'права', 'прав')} · {user?.modules.length ?? 0}{' '}
            {plural(user?.modules.length ?? 0, 'модуль', 'модуля', 'модулей')}
          </dd>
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
      </div>
      <div className={cn(card, 'flex flex-col gap-2.5')}>
        <div className={cardTitle}>
          <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={20} /> Оформление
        </div>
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
      </div>
      </div>
      <div className="flex flex-col gap-2.5">
      <div className={cn('card', formStack)}>
        <div className={cardTitle}>
          <Icon name="lock" size={20} /> Смена пароля
        </div>
        <Field label="Текущий пароль" error={form.of('currentPassword')}>
          <input type="password" value={cur} autoComplete="current-password" onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="Новый пароль" hint="Минимум 8 символов" error={form.of('newPassword')}>
          <input type="password" value={next} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Button
          tone="primary"
          loading={pending}
          onClick={async () => {
            if (!form.valid()) return;
            const r = await run(() => api('/api/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: next } }), { success: 'Пароль изменён', onError: form.handle });
            if (r) {
              setCur('');
              setNext('');
              form.reset();
            }
          }}
        >
          Сменить пароль
        </Button>
      </div>
      </div>
    </div>
  );
}
