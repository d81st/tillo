import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../shared/api';
import { useAuth } from '../shared/auth';
import { Icon } from '../shared/icons';
import { Button, Field, IconButton } from '../shared/ui';

export default function LoginPage() {
  const { login, loginTelegram } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tg, setTg] = useState(false);

  useEffect(() => {
    api<{ telegramLogin: boolean }>('/api/auth/config')
      .then((c) => setTg(c.telegramLogin && !!window.Telegram?.WebApp?.initData))
      .catch(() => {});
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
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
        <Field label="Логин">
          <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </Field>
        <Field label="Пароль">
          <div className="pwd-wrap">
            <input type={showPwd ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <IconButton icon={showPwd ? 'eyeOff' : 'eye'} label={showPwd ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShowPwd((v) => !v)} />
          </div>
        </Field>
        {error && <div className="field-msg">{error}</div>}
        <Button tone="primary" type="submit" size="lg" loading={busy} disabled={!username.trim() || !password.trim()}>
          Войти
        </Button>
        {tg && (
          <Button
            tone="secondary"
            icon="send"
            disabled={busy}
            onClick={async () => {
              setError('');
              setBusy(true);
              try {
                await loginTelegram(window.Telegram!.WebApp!.initData!);
                navigate('/', { replace: true });
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Войти через Telegram
          </Button>
        )}
      </form>
    </div>
  );
}
