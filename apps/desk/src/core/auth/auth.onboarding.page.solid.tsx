import { createSignal, For, Show } from 'solid-js';
import { errorMessage } from '../../shared/api';
import { useAuth } from '../../solid/shared/auth';
import { Icon } from '../../solid/shared/icons.solid';
import { Card, Input } from '../../solid/components/ui/parts.solid';
import { Button, Field, fieldMsg, useFormError } from '../../solid/shared/ui';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { required } from '../../shared/validate';
import type { Industry, ModuleKey } from '../../shared/types';
import { INDUSTRIES } from '../../shared/industry';
import IndustryPicker from '../../solid/shared/IndustryPicker.solid';
import ModulesPicker from '../settings/components/ModulesPicker.solid';
import { rpc } from '@/shared/rpc';

/** Первый вход владельца нового бизнеса: название, отрасль и модули. Потом всё меняется в настройках */
export default function OnboardingPage() {
  const { user, reloadUser, logout, switchBusiness } = useAuth();
  const me = user();
  // Новый бизнес добавлен из другого: можно вернуться туда, не настраивая этот
  const others = () => (user()?.businesses ?? []).filter((b) => b.businessId !== user()?.businessId && !b.blocked);
  // Отрасль ещё никто не выбирал — не выбираем за человека: иначе, пролистав, салон стал бы игровым клубом
  const startIndustry: Industry | null = me?.industry && me.industry !== 'game_club' ? me.industry : null;
  const [step, setStep] = createSignal<1 | 2>(1);
  const [name, setName] = createSignal(me?.businessName ?? '');
  // Долги — основа продукта: в новом клубе включены сразу, владелец может выключить
  const [industry, setIndustry] = createSignal<Industry | null>(startIndustry);
  const [modules, setModules] = createSignal<ModuleKey[]>([...(INDUSTRIES.find((i) => i.value === startIndustry)?.modules ?? []), 'debts']);
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название')],
    ['industry', !industry() && 'Выберите, чем вы занимаетесь, — от этого зависят разделы программы'],
  ]);

  async function finish() {
    if (busy()) return;
    setError('');
    setBusy(true);
    try {
      await rpc.settings.onboarding({ name: name().trim(), modules: modules(), industry: industry()! });
      await reloadUser();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class={loginPage}>
      <Card
        as="form"
        class={loginCard}
        style={{ 'max-width': '480px' }}
        onSubmit={(e: SubmitEvent) => {
          e.preventDefault();
          if (step() === 1) {
            if (form.valid()) setStep(2);
          } else void finish();
        }}
      >
        <div class={loginBrand}>
          <Icon name="settings" size={28} /> Первая настройка
        </div>
        <div class="text-muted-foreground" style={{ 'text-align': 'center' }}>
          Шаг {step()} из 2
        </div>
        <Show
          when={step() === 1}
          fallback={
            <>
              <div class="text-muted-foreground">Выберите, чем будете пользоваться. Включить или выключить модуль можно в любой момент в Настройки → Модули — данные не пропадут.</div>
              <ModulesPicker value={modules()} onChange={setModules} industry={industry()!} showBusinessesLink={false} />
              <Show when={error()}>
                <div class={fieldMsg}>{error()}</div>
              </Show>
              <Button tone="primary" type="submit" size="lg" loading={busy()}>
                Начать работу
              </Button>
              <Button tone="ghost" onClick={() => setStep(1)} disabled={busy()}>
                Назад
              </Button>
            </>
          }
        >
          <Field label="Название *" hint="Видно в шапке, на чеках и в напоминаниях о долге" error={form.of('name')}>
            <Input type="text" value={name()} maxLength={60} ref={(el) => queueMicrotask(() => el.focus())} onInput={(e) => setName(e.currentTarget.value)} />
          </Field>
          <Field label="Чем вы занимаетесь *" error={form.of('industry')}>
            <IndustryPicker
              value={industry() ?? ''}
              onChange={(ind) => {
                setIndustry(ind);
                // Отрасль сразу предлагает нужные модули; на шаге 2 их можно поправить
                setModules([...INDUSTRIES.find((i) => i.value === ind)!.modules, 'debts']);
              }}
            />
          </Field>
          <Button tone="primary" type="submit" size="lg">
            Дальше
          </Button>
        </Show>
        <For each={others().slice(0, 3)}>
          {(b) => (
            <Button tone="ghost" icon="chevronLeft" onClick={() => switchBusiness(b.businessId).catch((e) => setError(errorMessage(e)))} disabled={busy()}>
              Вернуться в «{b.name}»
            </Button>
          )}
        </For>
        <Button tone="ghost" onClick={() => logout()} disabled={busy()}>
          Выйти
        </Button>
      </Card>
    </div>
  );
}
