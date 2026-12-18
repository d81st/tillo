import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, errorText, post, setToken } from '../../shared/api';
import type { StaffView } from '../../shared/types';
import { Button, Field, Input, Note } from '../../shared/ui';

/** Первая настройка кассы и вход сотрудника */

interface LoginResult {
  token: string;
  staff: StaffView;
}

function Frame({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid size-11 place-items-center rounded-[12px] bg-accent text-lg font-extrabold text-white">T</div>
          <div>
            <div className="text-[13px] font-semibold tracking-wide text-muted uppercase">Tillo · касса зала</div>
            <div className="text-xl leading-tight font-extrabold">{title}</div>
          </div>
        </div>
        <p className="mb-5 text-sm text-muted">{text}</p>
        {children}
      </div>
    </div>
  );
}

export function SetupPage({ onDone }: { onDone: (me: StaffView) => void }) {
  const [clubName, setClubName] = useState('');
  const [name, setName] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 6) return setError('Пароль — минимум 6 символов');
    setBusy(true);
    setError(null);
    try {
      const out = await post<LoginResult>('/setup', { clubName, name, login, password });
      setToken(out.token);
      onDone(out.staff);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'VALIDATION' ? 'Проверьте поля: логин — латиницей от 3 символов, пароль — от 6' : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title="Первая настройка" text="Касса запущена впервые. Назовите клуб и создайте администратора — он добавит компьютеры, тарифы и кассиров.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Название клуба">
          <Input value={clubName} onChange={(e) => setClubName(e.target.value)} placeholder="Например, Arena" maxLength={60} required autoFocus />
        </Field>
        <Field label="Ваше имя">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Как вас показывать в отчётах" maxLength={60} required />
        </Field>
        <Field label="Логин" hint="Латиница, цифры и _ . - — от 3 символов">
          <Input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" maxLength={30} required />
        </Field>
        <Field label="Пароль" hint="Минимум 6 символов">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" maxLength={200} required />
        </Field>
        {error && <Note tone="out">{error}</Note>}
        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>
          Создать и войти
        </Button>
      </form>
    </Frame>
  );
}

export function LoginPage({ club, onDone }: { club: string; onDone: (me: StaffView) => void }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await post<LoginResult>('/login', { login, password });
      setToken(out.token);
      onDone(out.staff);
    } catch (err) {
      setError(errorText(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title={club} text="Войдите логином кассы или своим логином Tillo: продажи и смена записываются на ваше имя.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Логин">
          <Input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" maxLength={60} required autoFocus />
        </Field>
        <Field label="Пароль">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength={200} required />
        </Field>
        {error && <Note tone="out">{error}</Note>}
        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>
          Войти
        </Button>
      </form>
    </Frame>
  );
}
