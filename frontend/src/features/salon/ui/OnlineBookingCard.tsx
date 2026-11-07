import { useEffect, useState } from 'react';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Chips, Field, Switch, useAction, useToast } from '../../../shared/ui/index';
import type { SalonSettings } from '../../../shared/types';
import { Card, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';

const REMIND: Array<{ value: SalonSettings['remindMin']; label: string }> = [
  { value: 0, label: 'Не напоминать' },
  { value: 60, label: 'За 1 час' },
  { value: 120, label: 'За 2 часа' },
  { value: 180, label: 'За 3 часа' },
  { value: 1440, label: 'За день' },
];

/**
 * Запись через Telegram: клиент сам выбирает услугу, мастера и свободное время по графику,
 * получает напоминание с кнопками «Приду» / «Отменить». Ссылку салон раздаёт клиентам.
 */
export default function OnlineBookingCard() {
  const { can, hasModule } = useAuth();
  const toast = useToast();
  const manage = can('services.manage') || can('settings.manage');
  const data = usePolling(() => api<SalonSettings>('/api/salon/settings'), 0);
  const { run, pending } = useAction();
  const [days, setDays] = useState('14');
  useEffect(() => {
    if (data.data) setDays(String(data.data.daysAhead));
  }, [data.data]);
  const s = data.data;
  if (!s) return null;

  const save = async (patch: Partial<SalonSettings>) => {
    const body = { onlineBooking: s.onlineBooking, remindMin: s.remindMin, daysAhead: s.daysAhead, ...patch };
    const r = await run(() => api<SalonSettings>('/api/salon/settings', { method: 'PUT', body }), { success: 'Сохранено' });
    if (r) data.refresh();
  };
  const copy = async () => {
    if (!s.bookingLink) return;
    try {
      await navigator.clipboard.writeText(s.bookingLink);
      toast.success('Ссылка скопирована');
    } catch {
      toast.error('Не удалось скопировать — выделите ссылку вручную');
    }
  };
  const share = async () => {
    if (!s.bookingLink) return;
    if (navigator.share) await navigator.share({ title: 'Запись в салон', url: s.bookingLink }).catch(() => {});
    else await copy();
  };

  const telegramOn = hasModule('telegram') && s.telegramModule;
  return (
    <Card className="flex flex-col gap-3">
      <CardTitle>
        <Icon name="send" size={20} /> Запись через Telegram
      </CardTitle>
      {!telegramOn && (
        <Alert>Включите модуль «Telegram-бот для клиентов» в Настройки → Модули — запись и напоминания работают через него.</Alert>
      )}
      {telegramOn && !s.botConfigured && <Alert>Бот ещё не подключён на сервере — запись заработает, когда администратор системы подключит бота.</Alert>}
      <Switch
        checked={s.onlineBooking}
        disabled={!manage || pending || !telegramOn}
        onChange={(v) => save({ onlineBooking: v })}
        label="Клиенты записываются сами"
        description="Услуга → мастер → день → свободное время по графику. Запись сразу появляется в «Записях» с пометкой Telegram."
      />
      {s.onlineBooking && s.bookingLink && (
        <Field label="Ссылка для клиентов" hint="Отправьте в Instagram, WhatsApp, повесьте у кассы. Ссылка открывает бота сразу на записи в ваш салон.">
          <div className="flex gap-2">
            <Input type="text" readOnly value={s.bookingLink} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 font-mono text-[13px]" />
            <Button tone="secondary" icon="copy" onClick={copy}>
              <span className="max-[480px]:hidden">Копировать</span>
            </Button>
            <Button tone="secondary" icon="send" onClick={share} aria-label="Поделиться" />
          </div>
        </Field>
      )}
      <Field label="Напоминание клиенту" hint="Тем, кто записался через бота или чей номер привязан к боту. С кнопками «Приду» и «Отменить».">
        <Chips options={REMIND} value={s.remindMin} onChange={(v) => manage && save({ remindMin: v })} />
      </Field>
      {s.onlineBooking && (
        <Field label="На сколько дней вперёд можно записаться">
          <div className="flex gap-2">
            <Input type="number" inputMode="numeric" min={1} max={60} value={days} onChange={(e) => setDays(e.target.value)} className="w-24" disabled={!manage} />
            <Button
              tone="secondary"
              disabled={!manage || pending || Number(days) === s.daysAhead || !(Number(days) >= 1 && Number(days) <= 60)}
              onClick={() => save({ daysAhead: Number(days) })}
            >
              Сохранить
            </Button>
          </div>
        </Field>
      )}
    </Card>
  );
}
