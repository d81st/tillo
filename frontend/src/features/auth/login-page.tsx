import { useRef, useState, type FormEvent } from 'react';
import { BRAND } from '../../shared/brand';
import Logo from '../../shared/Logo';
import { useNavigate } from 'react-router-dom';
import { errorMessage, takeLogoutReason } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { Button, Field, IconButton, fieldMsg, useFormError } from '../../shared/ui/index';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { required } from '../../shared/validate';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

/**
 * Недавние логины на этом устройстве (без паролей): работнику с отдельными логинами в двух бизнесах
 * не нужно каждый раз вспоминать и набирать логин — нажал и ввёл пароль.
 */
const RECENT_KEY = 'tillo.recentLogins';
function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 4) : [];
  } catch {
    return [];
  }
}
function rememberLogin(name: string) {
  try {
    const n = name.trim();
    localStorage.setItem(RECENT_KEY, JSON.stringify([n, ...readRecent().filter((x) => x.toLowerCase() !== n.toLowerCase())].slice(0, 4)));
  } catch {
    /* хранилище недоступно — просто без подсказок */
  }
}
function forgetLogin(name: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(readRecent().filter((x) => x !== name)));
  } catch {
    /* ничего */
  }
}

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState(() => takeLogoutReason() ?? '');
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState(readRecent);
  const passwordRef = useRef<HTMLInputElement>(null);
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
      rememberLogin(username);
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
        {recent.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Входили с этого телефона</span>
            <div className="flex flex-wrap gap-1.5">
              {recent.map((r) => (
                <span key={r} className={'inline-flex min-h-10 items-center rounded-full border ' + (username === r ? 'border-primary text-primary' : 'border-border')}>
                  <button
                    type="button"
                    className="min-h-10 pr-1 pl-3.5 text-[14px] font-semibold"
                    onClick={() => {
                      setUsername(r);
                      setPassword('');
                      passwordRef.current?.focus();
                    }}
                  >
                    {r}
                  </button>
                  <button
                    type="button"
                    className="min-h-10 px-2 text-muted-foreground"
                    aria-label={`Забыть логин ${r} на этом телефоне`}
                    onClick={() => {
                      forgetLogin(r);
                      setRecent(readRecent());
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
        <Field label="Логин" error={form.of('username')}>
          <Input type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </Field>
        <Field label="Пароль" error={form.of('password')}>
          <div className="relative [&_input]:pr-[50px] [&>[data-slot=icon-button]]:absolute [&>[data-slot=icon-button]]:top-1/2 [&>[data-slot=icon-button]]:right-0.5 [&>[data-slot=icon-button]]:[transform:translateY(-50%)]">
            <Input ref={passwordRef} type={showPwd ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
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
