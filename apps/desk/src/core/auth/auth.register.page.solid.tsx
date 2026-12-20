/** @jsxImportSource solid-js */
import { createSignal, Match, onCleanup, onMount, Show, Switch } from 'solid-js';
import { BRAND } from '../../shared/brand';
import Logo from '../../solid/shared/Logo.solid';
import { Link } from '../../solid/shared/Link.solid';
import { errorMessage } from '../../shared/api';
import { useAuth } from '../../solid/shared/auth';
import { maskPhone, plural } from '../../shared/format';
import { Card, Input } from '../../solid/components/ui/parts.solid';
import { Button, Field, IconButton, fieldMsg, spinner, useFormError } from '../../solid/shared/ui';
import { login as loginRule, password as passwordRule, phone as phoneRule, required } from '../../shared/validate';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { rpc } from '../../shared/rpc';

interface SignupInfo {
  open: boolean;
  trialDays: number;
}

/** Регистрация бизнеса самим владельцем: после неё сразу окно первой настройки */
export default function RegisterPage() {
  const { enterBusiness } = useAuth();
  const [info, setInfo] = createSignal<SignupInfo | null>(null);
  const [businessName, setBusinessName] = createSignal('');
  const [fullName, setFullName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [username, setUsername] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [showPwd, setShowPwd] = createSignal(false);
  // Ловушка для ботов: человек это поле не видит и не заполняет
  const [website, setWebsite] = createSignal('');
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  let alive = true;
  onCleanup(() => (alive = false));

  onMount(() => {
    rpc.signup
      .info()
      .then((d) => alive && setInfo(d))
      .catch(() => alive && setInfo({ open: false, trialDays: 0 }));
  });

  const form = useFormError(() => [
    ['businessName', required(businessName(), 'Укажите название бизнеса')],
    ['fullName', required(fullName(), 'Укажите ваше имя')],
    ['phone', phoneRule(phone())],
    ['username', loginRule(username())],
    ['password', passwordRule(password())],
  ]);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy() || !form.valid()) return;
    setError('');
    setBusy(true);
    try {
      const data = await rpc.signup.register({
        businessName: businessName().trim(),
        fullName: fullName().trim(),
        phone: phone(),
        username: username().trim(),
        password: password(),
        website: website(),
      });
      await enterBusiness(data.token, '/');
    } catch (err) {
      if (!form.handle(err)) setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div class={loginPage}>
      <Card as="form" class={loginCard} onSubmit={onSubmit} style={{ 'max-width': '440px' }}>
        <div class={loginBrand}>
          <Logo size={40} /> {BRAND.name}
        </div>
        <Switch>
          <Match when={!info()}>
            <div class="flex justify-center py-6">
              <span class={spinner} aria-label="Загрузка" />
            </div>
          </Match>
          <Match when={!info()!.open}>
            <div class="text-center text-[15px] font-semibold">Регистрация сейчас закрыта</div>
            <div class="text-center text-[14px] text-muted-foreground">Чтобы подключить бизнес, свяжитесь с нами — мы создадим его и выдадим вход.</div>
          </Match>
          <Match when={info()!.open}>
            <div class="-mt-2 text-center">
              <div class="text-[15px] font-semibold">Регистрация бизнеса</div>
              <div class="text-[13px] text-muted-foreground">
                {info()!.trialDays} {plural(info()!.trialDays, 'день', 'дня', 'дней')} бесплатно — все возможности, без карты
              </div>
            </div>
            <Field label="Название бизнеса *" hint="Клуб, кафе, салон, магазин или гостиница — отрасль выберете на следующем шаге" error={form.of('businessName')}>
              <Input type="text" value={businessName()} maxLength={60} ref={(el) => queueMicrotask(() => el.focus())} placeholder="Например: Бильярд Чиланзар" onInput={(e) => setBusinessName(e.currentTarget.value)} />
            </Field>
            <Field label="Ваше имя *" error={form.of('fullName')}>
              <Input type="text" value={fullName()} maxLength={100} autocomplete="name" onInput={(e) => setFullName(e.currentTarget.value)} />
            </Field>
            <Field label="Телефон *" hint="Для связи по подписке" error={form.of('phone')}>
              <Input
                type="tel"
                inputmode="tel"
                autocomplete="tel"
                placeholder="+998 XX XXX XX XX"
                value={phone()}
                onInput={(e) => {
                  const v = maskPhone(e.currentTarget.value);
                  e.currentTarget.value = v;
                  setPhone(v);
                }}
              />
            </Field>
            <Field label="Логин *" hint="Латиница, цифры и _ . - — им вы будете входить" error={form.of('username')}>
              <Input type="text" value={username()} maxLength={30} autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck={false} onInput={(e) => setUsername(e.currentTarget.value)} />
            </Field>
            <Field label="Пароль *" hint="Минимум 8 символов" error={form.of('password')}>
              <div class="relative [&_input]:pr-[50px] [&>[data-slot=icon-button]]:absolute [&>[data-slot=icon-button]]:top-1/2 [&>[data-slot=icon-button]]:right-0.5 [&>[data-slot=icon-button]]:[transform:translateY(-50%)]">
                <Input type={showPwd() ? 'text' : 'password'} value={password()} autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck={false} onInput={(e) => setPassword(e.currentTarget.value)} />
                <IconButton icon={showPwd() ? 'eyeOff' : 'eye'} label={showPwd() ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShowPwd((v) => !v)} />
              </div>
            </Field>
            <div aria-hidden="true" class="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label>
                Сайт
                <input type="text" tabIndex={-1} autocomplete="off" value={website()} onInput={(e) => setWebsite(e.currentTarget.value)} />
              </label>
            </div>
            <Show when={error()}>
              <div class={fieldMsg}>{error()}</div>
            </Show>
            <Button tone="primary" type="submit" size="lg" loading={busy()}>
              Зарегистрировать
            </Button>
          </Match>
        </Switch>
        <Link to="/login" class="text-center text-[13px] text-muted-foreground underline-offset-4 hover:underline">
          Уже есть вход — войти
        </Link>
      </Card>
    </div>
  );
}
