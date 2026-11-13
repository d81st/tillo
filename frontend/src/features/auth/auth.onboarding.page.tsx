import { useState, type FormEvent } from 'react';
import { errorMessage } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { Icon } from '../../shared/icons';
import { Button, Field, fieldMsg, useFormError } from '../../shared/ui';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { required } from '../../shared/validate';
import type { Industry, ModuleKey } from '../../shared/types';
import { INDUSTRIES } from '../../shared/industry';
import { RadioCard, RadioGroup } from '@/components/ui/radio-group';
import { radioText } from '../../shared/ui';
import { cn } from '@/lib/utils';
import { ModulesPicker } from '../settings';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { settingsApi } from '../settings';

/** Первый вход владельца нового клуба: название и модули. Потом всё меняется в настройках */
export default function OnboardingPage() {
  const { user, reloadUser, logout, switchBusiness } = useAuth();
  // Новый бизнес добавлен из другого: можно вернуться туда, не настраивая этот
  const others = (user?.businesses ?? []).filter((b) => b.businessId !== user?.businessId && !b.blocked);
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState(user?.businessName ?? '');
  // Долги — основа продукта: в новом клубе включены сразу, владелец может выключить
  const [industry, setIndustry] = useState<Industry>((user?.industry as Industry | undefined) ?? 'game_club');
  const [modules, setModules] = useState<ModuleKey[]>([...INDUSTRIES.find((i) => i.value === ((user?.industry as Industry | undefined) ?? 'game_club'))!.modules, 'debts']);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useFormError([['name', required(name, 'Укажите название клуба')]]);

  async function finish(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await settingsApi.completeOnboarding({ name: name.trim(), modules, industry });
      await reloadUser();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={loginPage}>
      <Card asChild className={loginCard}><form style={{ maxWidth: 480 }} onSubmit={step === 1 ? (e) => { e.preventDefault(); if (form.valid()) setStep(2); } : finish}>
        <div className={loginBrand}>
          <Icon name="settings" size={28} /> Первая настройка
        </div>
        <div className="text-muted-foreground" style={{ textAlign: 'center' }}>Шаг {step} из 2</div>
        {step === 1 ? (
          <>
            <Field label="Название *" hint="Видно в шапке, на чеках и в напоминаниях о долге" error={form.of('name')}>
              <Input type="text" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Чем вы занимаетесь">
              <RadioGroup
                value={industry}
                onValueChange={(v) => {
                  const ind = v as Industry;
                  setIndustry(ind);
                  // Отрасль сразу предлагает нужные модули; на шаге 2 их можно поправить
                  setModules([...INDUSTRIES.find((i) => i.value === ind)!.modules, 'debts']);
                }}
              >
                {INDUSTRIES.map((i) => (
                  <RadioCard key={i.value} value={i.value}>
                    <Icon name={i.icon} size={20} />
                    <span className={cn('min-w-0 flex-1', radioText)}>
                      {i.label}
                      <small>{i.desc}</small>
                    </span>
                  </RadioCard>
                ))}
              </RadioGroup>
            </Field>
            <Button tone="primary" type="submit" size="lg">
              Дальше
            </Button>
          </>
        ) : (
          <>
            <div className="text-muted-foreground">Выберите, чем будете пользоваться. Включить или выключить модуль можно в любой момент в Настройки → Модули — данные не пропадут.</div>
            <ModulesPicker value={modules} onChange={setModules} industry={industry} showBusinessesLink={false} />
            {error && <div className={fieldMsg}>{error}</div>}
            <Button tone="primary" type="submit" size="lg" loading={busy}>
              Начать работу
            </Button>
            <Button tone="ghost" onClick={() => setStep(1)} disabled={busy}>
              Назад
            </Button>
          </>
        )}
        {others.slice(0, 3).map((b) => (
          <Button key={b.businessId} tone="ghost" icon="chevronLeft" onClick={() => switchBusiness(b.businessId).catch((e) => setError(errorMessage(e)))} disabled={busy}>
            Вернуться в «{b.name}»
          </Button>
        ))}
        <Button tone="ghost" onClick={() => logout()} disabled={busy}>
          Выйти
        </Button>
      </form></Card>
    </div>
  );
}
