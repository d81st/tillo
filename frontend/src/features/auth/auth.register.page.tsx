import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BRAND } from '../../shared/brand';
import Logo from '../../shared/Logo';
import { errorMessage } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { maskPhone, plural } from '../../shared/format';
import type { User } from '../../shared/types';
import { Button, Field, IconButton, fieldMsg, spinner, useFormError } from '../../shared/ui';
import { login as loginRule, password as passwordRule, phone as phoneRule, required } from '../../shared/validate';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import * as authApi from './auth.api';

interface SignupInfo {
  open: boolean;
  trialDays: number;
}

/** Регистрация бизнеса самим владельцем: после неё сразу окно первой настройки */
export default function RegisterPage() {
  const { enterBusiness } = useAuth();
  const [info, setInfo] = useState<SignupInfo | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  // Ловушка для ботов: человек это поле не видит и не заполняет
  const [website, setWebsite] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    authApi
      .signupInfo<SignupInfo>()
      .then((d) => alive && setInfo(d))
      .catch(() => alive && setInfo({ open: false, trialDays: 0 }));
    return () => {
      alive = false;
    };
  }, []);

  const form = useFormError([
    ['businessName', required(businessName, 'Укажите название бизнеса')],
    ['fullName', required(fullName, 'Укажите ваше имя')],
    ['phone', phoneRule(phone)],
    ['username', loginRule(username)],
    ['password', passwordRule(password)],
  ]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || !form.valid()) return;
    setError('');
    setBusy(true);
    try {
      const data = await authApi.signup<{ token: string; user: User }>({
        businessName: businessName.trim(),
        fullName: fullName.trim(),
        phone,
        username: username.trim(),
        password,
        website,
      });
      await enterBusiness(data.token, '/');
    } catch (err) {
      if (!form.handle(err)) setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className={loginPage}>
      <Card asChild className={loginCard}>
        <form onSubmit={onSubmit} style={{ maxWidth: 440 }}>
          <div className={loginBrand}>
            <Logo size={40} /> {BRAND.name}
          </div>
          {!info ? (
            <div className="flex justify-center py-6">
              <span className={spinner} aria-label="Загрузка" />
            </div>
          ) : !info.open ? (
            <>
              <div className="text-center text-[15px] font-semibold">Регистрация сейчас закрыта</div>
              <div className="text-center text-[14px] text-muted-foreground">Чтобы подключить бизнес, свяжитесь с нами — мы создадим его и выдадим вход.</div>
            </>
          ) : (
            <>
              <div className="-mt-2 text-center">
                <div className="text-[15px] font-semibold">Регистрация бизнеса</div>
                <div className="text-[13px] text-muted-foreground">
                  {info.trialDays} {plural(info.trialDays, 'день', 'дня', 'дней')} бесплатно — все возможности, без карты
                </div>
              </div>
              <Field label="Название бизнеса *" hint="Клуб, кафе, салон, магазин или гостиница — отрасль выберете на следующем шаге" error={form.of('businessName')}>
                <Input type="text" value={businessName} maxLength={60} autoFocus placeholder="Например: Бильярд Чиланзар" onChange={(e) => setBusinessName(e.target.value)} />
              </Field>
              <Field label="Ваше имя *" error={form.of('fullName')}>
                <Input type="text" value={fullName} maxLength={100} autoComplete="name" onChange={(e) => setFullName(e.target.value)} />
              </Field>
              <Field label="Телефон *" hint="Для связи по подписке" error={form.of('phone')}>
                <Input type="tel" inputMode="tel" autoComplete="tel" placeholder="+998 XX XXX XX XX" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} />
              </Field>
              <Field label="Логин *" hint="Латиница, цифры и _ . - — им вы будете входить" error={form.of('username')}>
                <Input type="text" value={username} maxLength={30} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setUsername(e.target.value)} />
              </Field>
              <Field label="Пароль *" hint="Минимум 8 символов" error={form.of('password')}>
                <div className="relative [&_input]:pr-[50px] [&>[data-slot=icon-button]]:absolute [&>[data-slot=icon-button]]:top-1/2 [&>[data-slot=icon-button]]:right-0.5 [&>[data-slot=icon-button]]:[transform:translateY(-50%)]">
                  <Input type={showPwd ? 'text' : 'password'} value={password} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setPassword(e.target.value)} />
                  <IconButton icon={showPwd ? 'eyeOff' : 'eye'} label={showPwd ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShowPwd((v) => !v)} />
                </div>
              </Field>
              <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                <label>
                  Сайт
                  <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
                </label>
              </div>
              {error && <div className={fieldMsg}>{error}</div>}
              <Button tone="primary" type="submit" size="lg" loading={busy}>
                Зарегистрировать
              </Button>
            </>
          )}
          <Link to="/login" className="text-center text-[13px] text-muted-foreground underline-offset-4 hover:underline">
            Уже есть вход — войти
          </Link>
        </form>
      </Card>
    </div>
  );
}
