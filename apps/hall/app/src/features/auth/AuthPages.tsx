import { createSignal, For, Show, type ParentProps } from 'solid-js';
import { ApiError, errorText, post, setToken } from '../../shared/api';
import type { DemoInfo, StaffView } from '../../shared/types';
import { Button, Field, Input, Note } from '../../shared/ui';

/** Первая настройка кассы и вход сотрудника */

interface LoginResult {
  token: string;
  staff: StaffView;
}

function Frame(props: ParentProps<{ title: string; text: string }>) {
  return (
    <div class="grid min-h-dvh place-items-center px-4 py-8">
      <div class="w-full max-w-sm">
        <div class="mb-6 flex items-center gap-3">
          <div class="grid size-11 place-items-center rounded-[12px] bg-accent text-lg font-extrabold text-white">T</div>
          <div>
            <div class="text-[13px] font-semibold tracking-wide text-muted uppercase">Tillo · касса зала</div>
            <div class="text-xl leading-tight font-extrabold">{props.title}</div>
          </div>
        </div>
        <p class="mb-5 text-sm text-muted">{props.text}</p>
        {props.children}
      </div>
    </div>
  );
}

export function SetupPage(props: { onDone: (me: StaffView) => void }) {
  const [clubName, setClubName] = createSignal('');
  const [name, setName] = createSignal('');
  const [login, setLogin] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (password().length < 6) return setError('Пароль — минимум 6 символов');
    setBusy(true);
    setError(null);
    try {
      const out = await post<LoginResult>('/setup', { clubName: clubName(), name: name(), login: login(), password: password() });
      setToken(out.token);
      props.onDone(out.staff);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'VALIDATION' ? 'Проверьте поля: логин — латиницей от 3 символов, пароль — от 6' : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title="Первая настройка" text="Касса запущена впервые. Назовите клуб и создайте администратора — он добавит компьютеры, тарифы и кассиров.">
      <form onSubmit={submit} class="space-y-4">
        <Field label="Название клуба">
          <Input value={clubName()} onValue={setClubName} placeholder="Например, Arena" maxLength={60} required autofocus />
        </Field>
        <Field label="Ваше имя">
          <Input value={name()} onValue={setName} placeholder="Как вас показывать в отчётах" maxLength={60} required />
        </Field>
        <Field label="Логин" hint="Латиница, цифры и _ . - — от 3 символов">
          <Input value={login()} onValue={setLogin} autocomplete="username" autocapitalize="none" maxLength={30} required />
        </Field>
        <Field label="Пароль" hint="Минимум 6 символов">
          <Input type="password" value={password()} onValue={setPassword} autocomplete="new-password" maxLength={200} required />
        </Field>
        <Show when={error()}>
          <Note tone="out">{error()}</Note>
        </Show>
        <Button type="submit" variant="primary" size="lg" class="w-full" busy={busy()}>
          Создать и войти
        </Button>
      </form>
    </Frame>
  );
}

export function LoginPage(props: { club: string; demo?: DemoInfo; onDone: (me: StaffView) => void }) {
  const [login, setLogin] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  const enter = async (who: { login: string; password: string }) => {
    setBusy(true);
    setError(null);
    try {
      const out = await post<LoginResult>('/login', who);
      setToken(out.token);
      props.onDone(out.staff);
    } catch (err) {
      setError(errorText(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    void enter({ login: login(), password: password() });
  };

  const DemoLogin = (p: { demo: DemoInfo }) => (
    <Frame title={`${props.club} — показ`} text="Живой зал для знакомства с кассой: компьютеры, гости и деньги придуманы. Нажимайте что угодно — после закрытия ничего не сохраняется.">
      <div class="space-y-3">
        <For each={p.demo.logins}>
          {(l, i) => (
            <Button variant={i() === 0 ? 'primary' : undefined} size="lg" class="w-full" busy={busy()} onClick={() => void enter({ login: l.login, password: l.password })}>
              {l.title}
            </Button>
          )}
        </For>
        <Show when={error()}>
          <Note tone="out">{error()}</Note>
        </Show>
      </div>
    </Frame>
  );

  const PasswordLogin = () => (
    <Frame title={props.club} text="Войдите логином кассы или своим логином Tillo: продажи и смена записываются на ваше имя.">
      <form onSubmit={submit} class="space-y-4">
        <Field label="Логин">
          <Input value={login()} onValue={setLogin} autocomplete="username" autocapitalize="none" maxLength={60} required autofocus />
        </Field>
        <Field label="Пароль">
          <Input type="password" value={password()} onValue={setPassword} autocomplete="current-password" maxLength={200} required />
        </Field>
        <Show when={error()}>
          <Note tone="out">{error()}</Note>
        </Show>
        <Button type="submit" variant="primary" size="lg" class="w-full" busy={busy()}>
          Войти
        </Button>
      </form>
    </Frame>
  );

  return (
    <Show when={props.demo} fallback={<PasswordLogin />}>
      {(d) => <DemoLogin demo={d()} />}
    </Show>
  );
}
