import { useState, type FormEvent } from 'react';
import { api, errorMessage, setToken } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { Icon } from '../../shared/icons';
import { Button, Field, fieldMsg, useFormError } from '../../shared/ui/index';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { password as passwordRule, required } from '../../shared/validate';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

/** Первый вход с временным паролем: пока его не сменить, остальное приложение закрыто */
export default function ChangePasswordPage() {
  const { user, reloadUser, logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mismatch = repeat.length > 0 && repeat !== next;
  const form = useFormError([
    ['current', required(current, 'Введите временный пароль')],
    ['next', passwordRule(next, 'Новый пароль — минимум 8 символов') || (next === current.trim() && 'Новый пароль должен отличаться от временного')],
    ['repeat', repeat !== next && 'Пароли не совпадают'],
  ]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || !form.valid()) return;
    setError('');
    setBusy(true);
    try {
      const data = await api<{ token: string }>('/api/auth/change-password', { method: 'POST', body: { currentPassword: current.trim(), newPassword: next } });
      setToken(data.token);
      await reloadUser();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={loginPage}>
      <Card asChild className={loginCard}><form onSubmit={onSubmit}>
        <div className={loginBrand}>
          <Icon name="lock" size={28} /> Новый пароль
        </div>
        <div className="text-muted-foreground" style={{ textAlign: 'center' }}>
          {user?.fullName || user?.username}, вы вошли с временным паролем. Придумайте свой — его будете знать только вы.
        </div>
        <Field label="Временный пароль" error={form.of('current')}>
          <Input type="password" value={current} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} autoFocus />
        </Field>
        <Field label="Новый пароль" hint="Минимум 8 символов" error={form.of('next')}>
          <Input type="password" value={next} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Повторите новый пароль" error={mismatch ? 'Пароли не совпадают' : form.of('repeat')}>
          <Input type="password" value={repeat} autoComplete="new-password" onChange={(e) => setRepeat(e.target.value)} />
        </Field>
        {error && <div className={fieldMsg}>{error}</div>}
        <Button tone="primary" type="submit" size="lg" loading={busy}>
          Сохранить и войти
        </Button>
        <Button tone="ghost" onClick={() => logout()} disabled={busy}>
          Выйти
        </Button>
      </form></Card>
    </div>
  );
}
