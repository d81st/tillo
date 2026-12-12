/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Button, ErrorState, Field, Skeleton, Switch, useAction } from '../../../solid/shared/ui';
import * as schoolApi from '../school.api';

interface Settings {
  remindDay: number;
  notifyAbsent: boolean;
  botUsername: string | null;
}

/** Сообщения родителям (как SettingsTab.tsx): напоминание об оплате раз в месяц, пропуски; как подключить бота */
export default function SettingsTab() {
  const { run, pending } = useAction();
  const s = createLiveQuery({ fetch: () => schoolApi.settings<Settings>() });
  const [copied, setCopied] = createSignal(false);
  const save = (patch: Partial<Settings>) => {
    const d = s.data();
    if (!d) return;
    const body = { remindDay: d.remindDay, notifyAbsent: d.notifyAbsent, ...patch };
    void run(() => schoolApi.saveSettings<Settings>(body), { success: 'Сохранено' }).then((r) => r && s.setData(r));
  };
  const link = () => (s.data()?.botUsername ? `https://t.me/${s.data()!.botUsername}` : '');
  const parentText = () =>
    `Чтобы получать сообщения о посещаемости и оплате, откройте ${link()}, нажмите «Запустить» и «📱 Поделиться номером». Номер должен совпадать с тем, что вы дали центру.`;

  return (
    <Show when={!s.error()} fallback={<ErrorState message={s.error()} onRetry={s.refresh} />}>
      <Show when={s.data()} fallback={<Skeleton lines={4} />}>
        {(d) => (
          <div class="grid gap-3 lg:grid-cols-2">
            <Card class="flex flex-col gap-2.5">
              <CardTitle>
                <Icon name="send" size={20} /> Сообщения родителям в Telegram
              </CardTitle>
              <Field label="Напоминание об оплате" hint="Должникам — одно сообщение в месяц: кто, за какую группу и сколько. С 10:00">
                <NativeSelect onChange={(e) => save({ remindDay: Number(e.currentTarget.value) })} aria-label="Число месяца для напоминания">
                  <option value="0" selected={d().remindDay === 0}>
                    Не напоминать
                  </option>
                  <For each={Array.from({ length: 28 }, (_, i) => i + 1)}>
                    {(day) => (
                      <option value={day} selected={d().remindDay === day}>
                        {day}-го числа каждого месяца
                      </option>
                    )}
                  </For>
                </NativeSelect>
              </Field>
              <Switch checked={d().notifyAbsent} onChange={(v) => save({ notifyAbsent: v })} disabled={pending()} label="Сообщать о пропуске" description="Учитель отметил «не пришёл» — родителю сразу сообщение" />
              <div class="text-[13px] text-muted-foreground">В боте у родителя появится раздел «📚 Учёба»: расписание, посещаемость за месяц и сколько к оплате.</div>
            </Card>
            <Card class="flex flex-col gap-2.5">
              <CardTitle>
                <Icon name="phone" size={20} /> Как родителю подключиться
              </CardTitle>
              <Show when={link()} fallback={<div class="text-[14px] text-muted-foreground">Telegram-бот ещё не подключён на сервере.</div>}>
                <div class="text-[14px]">Отправьте родителям этот текст (в чат группы или лично):</div>
                <div class="rounded-md bg-surface-2 px-3 py-2 text-[14px]">{parentText()}</div>
                <Button
                  size="sm"
                  icon="copy"
                  class="self-start"
                  onClick={() =>
                    void navigator.clipboard?.writeText(parentText()).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    })
                  }
                >
                  {copied() ? 'Скопировано' : 'Скопировать текст'}
                </Button>
                <div class="text-[13px] text-muted-foreground">Сообщения приходят только тем, кто подключил бота с номером, указанным у ученика как номер родителя.</div>
              </Show>
            </Card>
          </div>
        )}
      </Show>
    </Show>
  );
}
