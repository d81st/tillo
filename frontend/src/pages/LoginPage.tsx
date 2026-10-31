import { useState, type FormEvent } from 'react';
import { BRAND } from '../shared/brand';
import Logo from '../components/Logo';
import { useNavigate } from 'react-router-dom';
import { errorMessage, takeLogoutReason } from '../shared/api';
import { useAuth } from '../shared/auth';
import { Button, Field, IconButton, fieldMsg, useFormError } from '../shared/ui';
import { loginBrand, loginCard, loginPage } from '../components/shell';
import { required } from '../shared/validate';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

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
    <div className={loginPage}>
      <Card asChild className={loginCard}><form onSubmit={onSubmit}>
        <div className={loginBrand}>
          <Logo size={40} /> {BRAND.name}
        </div>
        <div className="-mt-2 text-center text-[13px] text-muted-foreground">{BRAND.tagline}</div>
        <Field label="Логин" error={form.of('username')}>
          <Input type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </Field>
        <Field label="Пароль" error={form.of('password')}>
          <div className="relative [&_input]:pr-[50px] [&>[data-slot=icon-button]]:absolute [&>[data-slot=icon-button]]:top-1/2 [&>[data-slot=icon-button]]:right-0.5 [&>[data-slot=icon-button]]:[transform:translateY(-50%)]">
            <Input type={showPwd ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <IconButton icon={showPwd ? 'eyeOff' : 'eye'} label={showPwd ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShowPwd((v) => !v)} />
          </div>
        </Field>
        {error && <div className={fieldMsg}>{error}</div>}
        <Button tone="primary" type="submit" size="lg" loading={busy}>
          Войти
        </Button>
      </form></Card>
    </div>
  );
}
