import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage, takeLogoutReason } from '../shared/api';
import { useAuth } from '../shared/auth';
import { Icon } from '../shared/icons';
import { Button, Field, IconButton, fieldMsg, useFormError } from '../shared/ui';
import { required } from '../shared/validate';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState(() => takeLogoutReason() ?? '');
  const [busy, setBusy] = useState(false);
  const form = useFormError([
    ['username', required(username, 'Введите логин')],
    ['password', required(password, 'Введите пароль')],
  ]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || !form.valid()) return;
    setError('');
    setBusy(true);
    try {
      // Обрезаем случайные пробелы от телефонной клавиатуры/автозаполнения
      await login(username.trim(), password.trim());
      navigate('/', { replace: true });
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
          <Icon name="gamepad" size={32} /> Game Club
        </div>
        <Field label="Логин" error={form.of('username')}>
          <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </Field>
        <Field label="Пароль" error={form.of('password')}>
          <div className="pwd-wrap">
            <input type={showPwd ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <IconButton icon={showPwd ? 'eyeOff' : 'eye'} label={showPwd ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShowPwd((v) => !v)} />
          </div>
        </Field>
        {error && <div className={fieldMsg}>{error}</div>}
        <Button tone="primary" type="submit" size="lg" loading={busy}>
          Войти
        </Button>
      </form>
    </div>
  );
}
