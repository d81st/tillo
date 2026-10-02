import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { ROLE_LABELS, initials } from '../../shared/format';
import { Button, Field, useAction, useConfirm, useFormError } from '../../shared/ui';
import { password as passwordRule, required } from '../../shared/validate';

export default function AccountTab() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const form = useFormError([
    ['currentPassword', required(cur, 'Введите текущий пароль')],
    ['newPassword', passwordRule(next, 'Новый пароль — минимум 8 символов') || (next === cur && 'Новый пароль должен отличаться от текущего')],
  ]);
  return (
    <div className="stack">
      <div className="card">
        <div className="user-card">
          <div className="avatar-lg">{initials(user?.fullName || user?.username || '?')}</div>
          <div>
            <div className="user-name">{user?.fullName || user?.username}</div>
            <div className="muted">{user?.username} · {user ? ROLE_LABELS[user.role] : ''}</div>
          </div>
        </div>
      </div>
      <div className="card form">
        <div className="card-title">Смена пароля</div>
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
      <Button
        tone="danger"
        icon="logout"
        block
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
  );
}
