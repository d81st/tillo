import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { BRAND } from "../../shared/brand";
import { applyBrand, type BrandView } from "../../shared/brand.look";
import BrandMark from "../../solid/shared/BrandMark.solid";
import Logo from "../../solid/shared/Logo.solid";
import BrandBackdrop from "../brand/components/BrandBackdrop.solid";
import { Link } from "../../solid/shared/Link.solid";
import { useNavigate } from "../../solid/shared/router";
import { useAuth } from "../../solid/shared/auth";
import { ApiError, errorMessage, takeLogoutReason } from "../../shared/api";
import { getDevice, setDevice, type DeviceInfo } from "../../shared/device";
import { ROLE_LABELS, initials } from "../../shared/format";
import { required } from "../../shared/validate";
import { rpc } from "../../shared/rpc";
import {
  Avatar,
  AvatarFallback,
  Card,
  Input,
} from "../../solid/components/ui/parts.solid";
import {
  Button,
  Field,
  IconButton,
  fieldMsg,
  useFormError,
} from "../../solid/shared/ui";
import { loginBrand, loginCard, loginPage } from "../../app/shell";
import type { LoginCodeStep } from "../../solid/shell";

/**
 * Недавние логины на этом устройстве (без паролей): работнику с отдельными логинами в двух бизнесах
 * не нужно каждый раз вспоминать и набирать логин — нажал и ввёл пароль.
 */
const RECENT_KEY = "tillo.recentLogins";
function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string").slice(0, 4)
      : [];
  } catch {
    return [];
  }
}
function rememberLogin(name: string) {
  try {
    const n = name.trim();
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify(
        [
          n,
          ...readRecent().filter((x) => x.toLowerCase() !== n.toLowerCase()),
        ].slice(0, 4),
      ),
    );
  } catch {
    /* хранилище недоступно — просто без подсказок */
  }
}
function forgetLogin(name: string) {
  try {
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify(readRecent().filter((x) => x !== name)),
    );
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
async function loadDeviceStaff(
  device: DeviceInfo,
  onRevoked: (msg: string) => void,
): Promise<DeviceStaff[]> {
  try {
    const r = await fetch("/api/devices/me", {
      headers: { "X-Device-Token": device.token },
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401)
      onRevoked(
        "Устройство отключено от кассы. Подключите его заново кодом из CRM.",
      );
    else if (r.ok) {
      // Название могли поменять в CRM
      if (data.device?.name && data.device.name !== device.name)
        setDevice({
          ...device,
          name: data.device.name,
          businessName: data.device.businessName,
        });
      return data.staff as DeviceStaff[];
    }
  } catch {
    /* без связи — без плиток */
  }
  return [];
}

/** Вход: общий (Tillo) или со страницы бизнеса — с его лицом */
export default function LoginPage(props: { brand?: BrandView }) {
  const { login, loginCode } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [showPwd, setShowPwd] = createSignal(false);
  const [error, setError] = createSignal(takeLogoutReason() ?? "");
  const [busy, setBusy] = createSignal(false);
  const [recent, setRecent] = createSignal(readRecent());
  const [device, setDeviceState] = createSignal<DeviceInfo | null>(getDevice());
  const [staff, setStaff] = createSignal<DeviceStaff[] | null>(null);
  // Регистрацию открывает администратор системы; закрыта — ссылки на неё нет
  const [signup, setSignup] = createSignal<{
    open: boolean;
    trialDays: number;
  } | null>(null);
  // Вход с кодом из Telegram: пароль верный, ждём 6 цифр (глава 33)
  const [step, setStep] = createSignal<LoginCodeStep | null>(null);
  const [code, setCode] = createSignal("");
  let passwordInput: HTMLInputElement | undefined;
  let alive = true;
  onCleanup(() => (alive = false));

  const forgetDevice = (msg?: string) => {
    setDevice(null);
    setDeviceState(null);
    if (msg) setError(msg);
  };
  onMount(() => {
    const d = device();
    if (d)
      void loadDeviceStaff(d, forgetDevice).then(
        (list) => alive && setStaff(list),
      );
    rpc.signup
      .info()
      .then((d) => alive && setSignup(d))
      .catch(() => {});
  });
  const form = useFormError(() => [
    ["username", required(username(), "Введите логин")],
    ["password", required(password(), "Введите пароль")],
  ]);
  const pick = (name: string) => {
    setUsername(name);
    setPassword("");
    passwordInput?.focus();
  };

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy() || !form.valid()) return;
    setError("");
    setBusy(true);
    try {
      // Обрезаем случайные пробелы от телефонной клавиатуры/автозаполнения
      const next = await login(
        username().trim(),
        password().trim(),
        props.brand?.slug,
      );
      rememberLogin(username());
      if (next) {
        setCode("");
        setStep(next);
        return;
      }
      navigate("/", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === "DEVICE_REVOKED")
        forgetDevice();
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function onCode(e: SubmitEvent) {
    e.preventDefault();
    const s = step();
    if (busy() || !s) return;
    if (!/^\d{6}$/.test(code().trim())) {
      setError("Введите 6 цифр из Telegram");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await loginCode(s.ticket, code().trim());
      navigate("/", { replace: true });
    } catch (err) {
      // Код устарел, вход отменён кнопкой «Это не я» или попытки кончились — заново с пароля
      if (err instanceof ApiError && err.code === "CODE_EXPIRED") {
        setStep(null);
        setPassword("");
      }
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const header = () => (
    <Show
      when={props.brand}
      fallback={
        <div class={loginBrand}>
          <Logo size={40} /> {BRAND.name}
        </div>
      }
    >
      {(b) => (
        <div class="mb-1 flex flex-col items-center gap-3 text-center">
          <BrandMark name={b().business} logo={b().logo} size={72} />
          <h1 class="m-0 max-w-full font-heading text-[21px] leading-[1.25] font-bold break-words">
            {b().title || b().business}
          </h1>
        </div>
      )}
    </Show>
  );
  const page = () => (
    <>
      <Show when={step()}>
        {(s) => (
          <Card as="form" class={loginCard} onSubmit={onCode}>
            {header()}
            <div class="-mt-2 flex flex-col gap-1 text-center">
              <span class="text-[17px] font-semibold">Код из Telegram</span>
              <span class="text-[14px] text-muted-foreground">
                Пароль верный. Мы отправили 6 цифр в Telegram
                {s().bot ? ` — бот @${s().bot}` : ""}. Код действует 5 минут.
              </span>
            </div>
            <Field label="Код" error={undefined}>
              <Input
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                value={code()}
                onInput={(e) =>
                  setCode(e.currentTarget.value.replace(/\D/g, "").slice(0, 6))
                }
                ref={(el) => queueMicrotask(() => el.focus())}
                class="text-center font-mono text-[22px] tracking-[0.3em]"
              />
            </Field>
            <Show when={error()}>
              <div class={fieldMsg}>{error()}</div>
            </Show>
            <Button tone="primary" type="submit" size="lg" loading={busy()}>
              Войти
            </Button>
            <button
              type="button"
              class="min-h-10 text-center text-[13px] text-muted-foreground underline-offset-4 hover:underline"
              onClick={() => {
                setStep(null);
                setError("");
              }}
            >
              Назад — другой логин или пароль
            </button>
          </Card>
        )}
      </Show>
      <Show when={!step()}>
        <Card as="form" class={loginCard} onSubmit={onSubmit}>
          {header()}
          <Show
            when={device()}
            fallback={
              <Show
                when={props.brand}
                fallback={
                  <div class="-mt-2 text-center text-[13px] text-muted-foreground">
                    {BRAND.tagline}
                  </div>
                }
              >
                {(b) => (
                  <Show when={b().greeting}>
                    <div class="-mt-2 text-center text-[14px] break-words text-muted-foreground">
                      {b().greeting}
                    </div>
                  </Show>
                )}
              </Show>
            }
          >
            {(d) => (
              <div class="-mt-2 flex flex-col items-center gap-0.5 text-center">
                <span class="text-[15px] font-semibold">
                  Касса «{d().name}»
                </span>
                <span class="text-[13px] text-muted-foreground">
                  {d().businessName}
                </span>
              </div>
            )}
          </Show>
          <Show when={device() && staff()?.length}>
            <div class="flex flex-col gap-1.5">
              <span class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
                Кто работает
              </span>
              <div class="grid grid-cols-2 gap-2">
                <For each={staff()}>
                  {(s) => (
                    <button
                      type="button"
                      aria-pressed={username() === s.username}
                      class={
                        "flex min-h-14 items-center gap-2.5 rounded-md border px-2.5 text-left " +
                        (username() === s.username
                          ? "border-primary bg-[var(--accent-soft,transparent)]"
                          : "border-border")
                      }
                      onClick={() => pick(s.username)}
                    >
                      <Avatar size="sm">
                        <AvatarFallback>{initials(s.name)}</AvatarFallback>
                      </Avatar>
                      <span class="min-w-0">
                        <b class="block truncate text-[14px]">{s.name}</b>
                        <small class="block text-[12px] text-muted-foreground">
                          {ROLE_LABELS[s.role] ?? s.role}
                        </small>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
          <Show when={!device() && recent().length > 0}>
            <div class="flex flex-col gap-1.5">
              <span class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
                Входили с этого телефона
              </span>
              <div class="flex flex-wrap gap-1.5">
                <For each={recent()}>
                  {(r) => (
                    <span
                      class={
                        "inline-flex min-h-10 items-center rounded-full border " +
                        (username() === r
                          ? "border-primary text-primary"
                          : "border-border")
                      }
                    >
                      <button
                        type="button"
                        class="min-h-10 pr-1 pl-3.5 text-[14px] font-semibold"
                        onClick={() => pick(r)}
                      >
                        {r}
                      </button>
                      <button
                        type="button"
                        class="min-h-10 px-2 text-muted-foreground"
                        aria-label={`Забыть логин ${r} на этом телефоне`}
                        onClick={() => {
                          forgetLogin(r);
                          setRecent(readRecent());
                        }}
                      >
                        ×
                      </button>
                    </span>
                  )}
                </For>
              </div>
            </div>
          </Show>
          <Field label="Логин" error={form.of("username")}>
            <Input
              type="text"
              value={username()}
              onInput={(e) => setUsername(e.currentTarget.value)}
              ref={(el) => queueMicrotask(() => el.focus())}
              autocomplete="username"
              autocapitalize="none"
              autocorrect="off"
              spellcheck={false}
            />
          </Field>
          <Field label="Пароль" error={form.of("password")}>
            <div class="relative [&_input]:pr-[50px] [&>[data-slot=icon-button]]:absolute [&>[data-slot=icon-button]]:top-1/2 [&>[data-slot=icon-button]]:right-0.5 [&>[data-slot=icon-button]]:[transform:translateY(-50%)]">
              <Input
                ref={passwordInput}
                type={showPwd() ? "text" : "password"}
                value={password()}
                onInput={(e) => setPassword(e.currentTarget.value)}
                autocomplete="current-password"
                autocapitalize="none"
                autocorrect="off"
                spellcheck={false}
              />
              <IconButton
                icon={showPwd() ? "eyeOff" : "eye"}
                label={showPwd() ? "Скрыть пароль" : "Показать пароль"}
                onClick={() => setShowPwd((v) => !v)}
              />
            </div>
          </Field>
          <Show when={error()}>
            <div class={fieldMsg}>{error()}</div>
          </Show>
          <Button tone="primary" type="submit" size="lg" loading={busy()}>
            Войти
          </Button>
          <Show
            when={device()}
            fallback={
              <button
                type="button"
                class="min-h-10 text-center text-[13px] text-muted-foreground underline-offset-4 hover:underline"
                onClick={() => navigate("/device")}
              >
                Подключить это устройство как кассу
              </button>
            }
          >
            <button
              type="button"
              class="min-h-10 text-center text-[13px] text-muted-foreground underline-offset-4 hover:underline"
              onClick={() => forgetDevice()}
            >
              Это больше не касса — отключить на этом устройстве
            </button>
          </Show>
          <Show when={!props.brand && !device() && signup()?.open}>
            <Link
              to="/register"
              class="text-center text-[14px] font-semibold text-primary no-underline"
            >
              Зарегистрировать свой бизнес — {signup()!.trialDays} дн. бесплатно
            </Link>
          </Show>
          <Show when={props.brand}>
            <div class="flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
              <Logo size={16} /> Работает на {BRAND.name} ·
              <button
                type="button"
                class="min-h-10 underline-offset-4 hover:underline"
                onClick={() => {
                  navigate("/login");
                  // Общий вход: это устройство больше не привязано к странице бизнеса
                  applyBrand(null);
                }}
              >
                обычный вход
              </button>
            </div>
          </Show>
        </Card>
      </Show>
    </>
  );
  return (
    <Show when={props.brand} fallback={<div class={loginPage}>{page()}</div>}>
      {(b) => (
        <BrandBackdrop
          brand={b()}
          class="grid min-h-dvh place-items-center p-4"
        >
          {page()}
        </BrandBackdrop>
      )}
    </Show>
  );
}
