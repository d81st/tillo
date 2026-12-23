import { createSignal, Show } from 'solid-js';
import { BRAND } from '../../shared/brand';
import { loginPath } from '../../shared/brand.look';
import Logo from '../../solid/shared/Logo.solid';
import { useNavigate } from '../../solid/shared/router';
import { errorMessage } from '../../shared/api';
import { setDevice } from '../../shared/device';
import { Card, Input } from '../../solid/components/ui/parts.solid';
import { Button, Field, fieldMsg } from '../../solid/shared/ui';
import { loginBrand, loginCard, loginPage } from '../../app/shell';

/**
 * Подключить это устройство как кассу: владелец или администратор создаёт устройство в CRM
 * (Настройки → Устройства) и получает 6-значный код на 15 минут. Код вводят здесь, на планшете.
 */
export default function DevicePairPage() {
  const navigate = useNavigate();
  const [code, setCode] = createSignal('');
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy()) return;
    if (!/^\d{6}$/.test(code())) {
      setError('Код — 6 цифр');
      return;
    }
    setBusy(true);
    setError('');
    try {
      // Без общего api(): у устройства ещё нет ключа и сотрудник не вошёл
      const res = await fetch('/api/devices/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code() }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Не удалось подключить');
      setDevice({ token: data.token, id: data.device.id, name: data.device.name, businessName: data.device.businessName });
      navigate(loginPath(), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class={loginPage}>
      <Card as="form" class={loginCard} onSubmit={onSubmit}>
        <div class={loginBrand}>
          <Logo size={40} /> {BRAND.name}
        </div>
        <div class="-mt-2 text-center text-[15px] font-semibold">Подключить устройство как кассу</div>
        <div class="text-center text-[13px] text-muted-foreground">Код даёт владелец или администратор: Настройки → Устройства → «Подключить устройство».</div>
        <Field label="Код подключения">
          <Input
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxLength={6}
            value={code()}
            onInput={(e) => {
              const v = e.currentTarget.value.replace(/\D/g, '').slice(0, 6);
              e.currentTarget.value = v;
              setCode(v);
            }}
            placeholder="000000"
            ref={(el) => queueMicrotask(() => el.focus())}
            class="h-14 text-center font-mono text-[28px] tracking-[0.35em]"
            aria-label="Код подключения, 6 цифр"
          />
        </Field>
        <Show when={error()}>
          <div class={fieldMsg}>{error()}</div>
        </Show>
        <Button tone="primary" type="submit" size="lg" loading={busy()} disabled={code().length !== 6}>
          Подключить
        </Button>
        <Button tone="ghost" onClick={() => navigate(loginPath(), { replace: true })}>
          Назад ко входу
        </Button>
      </Card>
    </div>
  );
}
