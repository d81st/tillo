import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../shared/api';
import { useAuth } from '../shared/auth';
import { Icon } from '../shared/icons';
import { Button, Field } from '../shared/ui';

/** Первый вход с временным паролем: пока его не сменить, остальное приложение закрыто */
export default function ChangePasswordPage() {
  const { user, reloadUser, logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mismatch = repeat.length > 0 && repeat !== next;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || mismatch) return;
    setError('');
    setBusy(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: current.trim(), newPassword: next } });
      await reloadUser();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={onSubmit}>
        <div className="login-brand">
          <Icon name="lock" size={28} /> Новый пароль
        </div>
        <div className="muted" style={{ textAlign: 'center' }}>
          {user?.fullName || user?.username}, вы вошли с временным паролем. Придумайте свой — его будете знать только вы.
        </div>
        <Field label="Временный пароль">
          <input type="password" value={current} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} autoFocus />
        </Field>
        <Field label="Новый пароль" hint="Минимум 8 символов">
          <input type="password" value={next} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Повторите новый пароль" error={mismatch ? 'Пароли не совпадают' : undefined}>
          <input type="password" value={repeat} autoComplete="new-password" onChange={(e) => setRepeat(e.target.value)} />
        </Field>
        {error && <div className="field-msg">{error}</div>}
        <Button tone="primary" type="submit" size="lg" loading={busy} disabled={!current.trim() || next.length < 8 || repeat !== next}>
          Сохранить и войти
        </Button>
        <Button tone="ghost" onClick={() => logout()} disabled={busy}>
          Выйти
        </Button>
      </form>
    </div>
  );
}
