import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BRAND } from '../../shared/brand';
import Logo from '../../shared/Logo';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, errorMessage, takeLogoutReason } from '../../shared/api';
import { getDevice, setDevice, type DeviceInfo } from '../../shared/device';
import { ROLE_LABELS, initials } from '../../shared/format';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { useAuth } from '../../shared/auth';
import { Button, Field, IconButton, fieldMsg, useFormError } from '../../shared/ui';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { required } from '../../shared/validate';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import * as authApi from './auth.api';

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

interface DeviceStaff {
  username: string;
  name: string;
  role: keyof typeof ROLE_LABELS;
}

/** Касса клуба: сотрудники бизнеса плитками — нажал своё имя и ввёл пароль */
function useDeviceStaff(device: DeviceInfo | null, onRevoked: (msg: string) => void) {
  const [staff, setStaff] = useState<DeviceStaff[] | null>(null);
  useEffect(() => {
    if (!device) return;
    let alive = true;
    fetch('/api/devices/me', { headers: { 'X-Device-Token': device.token } })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.status === 401) onRevoked('Устройство отключено от кассы. Подключите его заново кодом из CRM.');
        else if (r.ok) {
          setStaff(data.staff);
          // Название могли поменять в CRM
          if (data.device?.name && data.device.name !== device.name) setDevice({ ...device, name: data.device.name, businessName: data.device.businessName });
        }
      })
      .catch(() => alive && setStaff([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.token]);
  return staff;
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
  const [device, setDeviceState] = useState<DeviceInfo | null>(getDevice);
  const forgetDevice = (msg?: string) => {
    setDevice(null);
    setDeviceState(null);
    if (msg) setError(msg);
  };
  const staff = useDeviceStaff(device, forgetDevice);
  // Регистрацию открывает администратор системы; закрыта — ссылки на неё нет
  const [signup, setSignup] = useState<{ open: boolean; trialDays: number } | null>(null);
  useEffect(() => {
    let alive = true;
    authApi
      .signupInfo<{ open: boolean; trialDays: number }>()
      .then((d) => alive && setSignup(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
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
      void navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'DEVICE_REVOKED') forgetDevice();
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
        {device ? (
          <div className="-mt-2 flex flex-col items-center gap-0.5 text-center">
            <span className="text-[15px] font-semibold">Касса «{device.name}»</span>
            <span className="text-[13px] text-muted-foreground">{device.businessName}</span>
          </div>
        ) : (
          <div className="-mt-2 text-center text-[13px] text-muted-foreground">{BRAND.tagline}</div>
        )}
        {device && staff && staff.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Кто работает</span>
            <div className="grid grid-cols-2 gap-2">
              {staff.map((s) => (
                <button
                  key={s.username}
                  type="button"
                  aria-pressed={username === s.username}
                  className={'flex min-h-14 items-center gap-2.5 rounded-md border px-2.5 text-left ' + (username === s.username ? 'border-primary bg-[var(--accent-soft,transparent)]' : 'border-border')}
                  onClick={() => {
                    setUsername(s.username);
                    setPassword('');
                    passwordRef.current?.focus();
                  }}
                >
                  <Avatar size="sm"><AvatarFallback>{initials(s.name)}</AvatarFallback></Avatar>
                  <span className="min-w-0">
                    <b className="block truncate text-[14px]">{s.name}</b>
                    <small className="block text-[12px] text-muted-foreground">{ROLE_LABELS[s.role] ?? s.role}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!device && recent.length > 0 && (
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
        {device ? (
          <button type="button" className="min-h-10 text-center text-[13px] text-muted-foreground underline-offset-4 hover:underline" onClick={() => forgetDevice()}>
            Это больше не касса — отключить на этом устройстве
          </button>
        ) : (
          <button type="button" className="min-h-10 text-center text-[13px] text-muted-foreground underline-offset-4 hover:underline" onClick={() => navigate('/device')}>
            Подключить это устройство как кассу
          </button>
        )}
        {!device && signup?.open && (
          <Link to="/register" className="text-center text-[14px] font-semibold text-primary no-underline">
            Зарегистрировать свой бизнес — {signup.trialDays} дн. бесплатно
          </Link>
        )}
      </form></Card>
    </div>
  );
}
