import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { BRAND } from '../../shared/brand';
import Logo from '../../shared/Logo';
import { errorMessage } from '../../shared/api';
import { setDevice } from '../../shared/device';
import { Button, Field, fieldMsg } from '../../shared/ui';
import { loginBrand, loginCard, loginPage } from '../../app/shell';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

/**
 * Подключить это устройство как кассу: владелец или администратор создаёт устройство в CRM
 * (Настройки → Устройства) и получает 6-значный код на 15 минут. Код вводят здесь, на планшете.
 */
export default function DevicePairPage() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code)) {
      setError('Код — 6 цифр');
      return;
    }
    setBusy(true);
    setError('');
    try {
      // Без общего api(): у устройства ещё нет ключа и сотрудник не вошёл
      const res = await fetch('/api/devices/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Не удалось подключить');
      setDevice({ token: data.token, id: data.device.id, name: data.device.name, businessName: data.device.businessName });
      void navigate('/login', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={loginPage}>
      <Card asChild className={loginCard}>
        <form onSubmit={onSubmit}>
          <div className={loginBrand}>
            <Logo size={40} /> {BRAND.name}
          </div>
          <div className="-mt-2 text-center text-[15px] font-semibold">Подключить устройство как кассу</div>
          <div className="text-center text-[13px] text-muted-foreground">Код даёт владелец или администратор: Настройки → Устройства → «Подключить устройство».</div>
          <Field label="Код подключения">
            <Input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              autoFocus
              className="h-14 text-center font-mono text-[28px] tracking-[0.35em]"
              aria-label="Код подключения, 6 цифр"
            />
          </Field>
          {error && <div className={fieldMsg}>{error}</div>}
          <Button tone="primary" type="submit" size="lg" loading={busy} disabled={code.length !== 6}>
            Подключить
          </Button>
          <Button tone="ghost" onClick={() => navigate('/login', { replace: true })}>
            Назад ко входу
          </Button>
        </form>
      </Card>
    </div>
  );
}
