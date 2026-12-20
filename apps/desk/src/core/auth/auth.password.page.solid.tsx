/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { errorMessage, setToken } from '../../shared/api';
import { useAuth } from '../../solid/shared/auth';
import { Icon } from '../../solid/shared/icons.solid';
import { Card, Input } from '../../solid/components/ui/parts.solid';
import { Button, Field, fieldMsg, useFormError } from '../../solid/shared/ui';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { password as passwordRule, required } from '../../shared/validate';
import { rpc } from '../../shared/rpc';

/** Первый вход с временным паролем: пока его не сменить, остальное приложение закрыто */
export default function ChangePasswordPage() {
  const { user, reloadUser, logout } = useAuth();
  const [current, setCurrent] = createSignal('');
  const [next, setNext] = createSignal('');
  const [repeat, setRepeat] = createSignal('');
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const mismatch = () => repeat().length > 0 && repeat() !== next();
  const form = useFormError(() => [
    ['current', required(current(), 'Введите временный пароль')],
    ['next', passwordRule(next(), 'Новый пароль — минимум 8 символов') || (next() === current().trim() && 'Новый пароль должен отличаться от временного')],
    ['repeat', repeat() !== next() && 'Пароли не совпадают'],
  ]);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy() || !form.valid()) return;
    setError('');
    setBusy(true);
    try {
      const data = await rpc.auth.changePassword({ currentPassword: current().trim(), newPassword: next() });
      setToken(data.token);
      await reloadUser();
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
          <Icon name="lock" size={28} /> Новый пароль
        </div>
        <div class="text-muted-foreground" style={{ 'text-align': 'center' }}>
          {user()?.fullName || user()?.username}, вы вошли с временным паролем. Придумайте свой — его будете знать только вы.
        </div>
        <Field label="Временный пароль" error={form.of('current')}>
          <Input type="password" value={current()} autocomplete="current-password" onInput={(e) => setCurrent(e.currentTarget.value)} ref={(el) => queueMicrotask(() => el.focus())} />
        </Field>
        <Field label="Новый пароль" hint="Минимум 8 символов" error={form.of('next')}>
          <Input type="password" value={next()} autocomplete="new-password" onInput={(e) => setNext(e.currentTarget.value)} />
        </Field>
        <Field label="Повторите новый пароль" error={mismatch() ? 'Пароли не совпадают' : form.of('repeat')}>
          <Input type="password" value={repeat()} autocomplete="new-password" onInput={(e) => setRepeat(e.currentTarget.value)} />
        </Field>
        <Show when={error()}>
          <div class={fieldMsg}>{error()}</div>
        </Show>
        <Button tone="primary" type="submit" size="lg" loading={busy()}>
          Сохранить и войти
        </Button>
        <Button tone="ghost" onClick={() => logout()} disabled={busy()}>
          Выйти
        </Button>
      </Card>
    </div>
  );
}
