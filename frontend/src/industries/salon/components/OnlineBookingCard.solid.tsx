/** @jsxImportSource solid-js */
import { createEffect, createSignal, on, Show } from 'solid-js';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Alert, Card, CardTitle, Input } from '../../../solid/components/ui/parts.solid';
import { Button, Chips, Field, Switch, useAction, useToast } from '../../../solid/shared/ui';
import type { SalonSettings } from '../salon.types';
import * as salonApi from '../salon.api';

const REMIND: Array<{ value: SalonSettings['remindMin']; label: string }> = [
  { value: 0, label: 'Не напоминать' },
  { value: 60, label: 'За 1 час' },
  { value: 120, label: 'За 2 часа' },
  { value: 180, label: 'За 3 часа' },
  { value: 1440, label: 'За день' },
];

/**
 * Запись через Telegram (как OnlineBookingCard.tsx): клиент сам выбирает услугу, мастера и свободное время по графику,
 * получает напоминание с кнопками «Приду» / «Отменить». Ссылку салон раздаёт клиентам.
 * Живые данные (темы salon и settings): включили модуль бота или поменяли запись в другом окне — карточка обновится сама.
 */
export default function OnlineBookingCard() {
  const { can, hasModule } = useAuth();
  const toast = useToast();
  const manage = () => can('services.manage') || can('settings.manage');
  const data = createLiveQuery({ fetch: () => salonApi.getSettings<SalonSettings>(), topics: ['salon', 'settings'] });
  const { run, pending } = useAction();
  const [days, setDays] = createSignal('14');
  createEffect(on(() => data.data()?.daysAhead, (d) => d !== undefined && setDays(String(d))));

  const save = async (patch: Partial<SalonSettings>) => {
    const s = data.data()!;
    const body = { onlineBooking: s.onlineBooking, remindMin: s.remindMin, daysAhead: s.daysAhead, ...patch };
    const r = await run(() => salonApi.updateSettings<SalonSettings>(body), { success: 'Сохранено' });
    if (r) void data.refresh();
  };
  const copy = async () => {
    const link = data.data()?.bookingLink;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Ссылка скопирована');
    } catch {
      toast.error('Не удалось скопировать — выделите ссылку вручную');
    }
  };
  const share = async () => {
    const link = data.data()?.bookingLink;
    if (!link) return;
    if (navigator.share) await navigator.share({ title: 'Запись в салон', url: link }).catch(() => {});
    else await copy();
  };

  return (
    <Show when={data.data()}>
      {(s) => {
        const telegramOn = () => hasModule('telegram') && s().telegramModule;
        return (
          <Card class="flex flex-col gap-3">
            <CardTitle>
              <Icon name="send" size={20} /> Запись через Telegram
            </CardTitle>
            <Show when={!telegramOn()}>
              <Alert>Включите модуль «Telegram-бот для клиентов» в Настройки → Модули — запись и напоминания работают через него.</Alert>
            </Show>
            <Show when={telegramOn() && !s().botConfigured}>
              <Alert>Бот ещё не подключён на сервере — запись заработает, когда администратор системы подключит бота.</Alert>
            </Show>
            <Switch
              checked={s().onlineBooking}
              disabled={!manage() || pending() || !telegramOn()}
              onChange={(v) => save({ onlineBooking: v })}
              label="Клиенты записываются сами"
              description="Услуга → мастер → день → свободное время по графику. Запись сразу появляется в «Записях» с пометкой Telegram."
            />
            <Show when={s().onlineBooking && s().bookingLink}>
              <Field label="Ссылка для клиентов" hint="Отправьте в Instagram, WhatsApp, повесьте у кассы. Ссылка открывает бота сразу на записи в ваш салон.">
                <div class="flex gap-2">
                  <Input type="text" readOnly value={s().bookingLink!} onFocus={(e) => e.currentTarget.select()} class="min-w-0 flex-1 font-mono text-[13px]" />
                  <Button tone="secondary" icon="copy" onClick={copy}>
                    <span class="max-[480px]:hidden">Копировать</span>
                  </Button>
                  <Button tone="secondary" icon="send" onClick={share} aria-label="Поделиться" />
                </div>
              </Field>
            </Show>
            <Field label="Напоминание клиенту" hint="Тем, кто записался через бота или чей номер привязан к боту. С кнопками «Приду» и «Отменить».">
              <Chips options={REMIND} value={s().remindMin} onChange={(v) => manage() && save({ remindMin: v })} />
            </Field>
            <Show when={s().onlineBooking}>
              <Field label="На сколько дней вперёд можно записаться">
                <div class="flex gap-2">
                  <Input type="number" inputMode="numeric" min={1} max={60} value={days()} onInput={(e) => setDays(e.currentTarget.value)} class="w-24" disabled={!manage()} />
                  <Button tone="secondary" disabled={!manage() || pending() || Number(days()) === s().daysAhead || !(Number(days()) >= 1 && Number(days()) <= 60)} onClick={() => save({ daysAhead: Number(days()) })}>
                    Сохранить
                  </Button>
                </div>
              </Field>
            </Show>
          </Card>
        );
      }}
    </Show>
  );
}
