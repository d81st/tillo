import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../shared/api';
import { useAuth } from '../shared/auth';
import { Icon } from '../shared/icons';
import { Button, Field, fieldMsg, useFormError } from '../shared/ui';
import { loginBrand, loginCard, loginPage } from '../components/shell';
import { required } from '../shared/validate';
import type { ModuleKey } from '../shared/types';
import ModulesPicker from '../components/ModulesPicker';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

/** Первый вход владельца нового клуба: название и модули. Потом всё меняется в настройках */
export default function OnboardingPage() {
  const { user, reloadUser, logout } = useAuth();
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState(user?.clubName ?? '');
  // Долги — основа продукта: в новом клубе включены сразу, владелец может выключить
  const [modules, setModules] = useState<ModuleKey[]>(['debts']);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useFormError([['name', required(name, 'Укажите название клуба')]]);

  async function finish(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await api('/api/settings/onboarding', { method: 'POST', body: { name: name.trim(), modules } });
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
          <Icon name="settings" size={28} /> Настройка клуба
        </div>
        <div className="text-muted-foreground" style={{ textAlign: 'center' }}>Шаг {step} из 2</div>
        {step === 1 ? (
          <>
            <Field label="Название клуба *" hint="Видно в шапке, на чеках и в напоминаниях о долге" error={form.of('name')}>
              <Input type="text" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button tone="primary" type="submit" size="lg">
              Дальше
            </Button>
          </>
        ) : (
          <>
            <div className="text-muted-foreground">Выберите, чем будете пользоваться. Включить или выключить модуль можно в любой момент в Настройки → Модули — данные не пропадут.</div>
            <ModulesPicker value={modules} onChange={setModules} />
            {error && <div className={fieldMsg}>{error}</div>}
            <Button tone="primary" type="submit" size="lg" loading={busy}>
              Начать работу
            </Button>
            <Button tone="ghost" onClick={() => setStep(1)} disabled={busy}>
              Назад
            </Button>
          </>
        )}
        <Button tone="ghost" onClick={() => logout()} disabled={busy}>
          Выйти
        </Button>
      </form></Card>
    </div>
  );
}
