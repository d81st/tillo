import { useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { Button, ErrorState, Field, Skeleton, Switch, useAction } from '../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';
import { Icon } from '../../../shared/icons';
import * as schoolApi from '../school.api';

interface Settings {
  remindDay: number;
  notifyAbsent: boolean;
  botUsername: string | null;
}

/** Сообщения родителям: напоминание об оплате раз в месяц, пропуски; как родителю подключить бота */
export default function SettingsTab() {
  const { run, pending } = useAction();
  const s = usePolling(() => schoolApi.settings<Settings>(), 0);
  const [copied, setCopied] = useState(false);
  const save = (patch: Partial<Settings>) => {
    if (!s.data) return;
    const body = { remindDay: s.data.remindDay, notifyAbsent: s.data.notifyAbsent, ...patch };
    run(() => schoolApi.saveSettings<Settings>(body), { success: 'Сохранено' }).then((r) => r && s.setData(r));
  };
  const link = s.data?.botUsername ? `https://t.me/${s.data.botUsername}` : '';
  const parentText = `Чтобы получать сообщения о посещаемости и оплате, откройте ${link}, нажмите «Запустить» и «📱 Поделиться номером». Номер должен совпадать с тем, что вы дали центру.`;

  if (s.error) return <ErrorState message={s.error} onRetry={s.refresh} />;
  if (!s.data) return <Skeleton lines={4} />;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card className="flex flex-col gap-2.5">
        <CardTitle><Icon name="send" size={20} /> Сообщения родителям в Telegram</CardTitle>
        <Field label="Напоминание об оплате" hint="Должникам — одно сообщение в месяц: кто, за какую группу и сколько. С 10:00">
          <NativeSelect value={String(s.data.remindDay)} onChange={(e) => save({ remindDay: Number(e.target.value) })} aria-label="Число месяца для напоминания">
            <option value="0">Не напоминать</option>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}-го числа каждого месяца</option>)}
          </NativeSelect>
        </Field>
        <Switch checked={s.data.notifyAbsent} onChange={(v) => save({ notifyAbsent: v })} disabled={pending} label="Сообщать о пропуске" description="Учитель отметил «не пришёл» — родителю сразу сообщение" />
        <div className="text-[13px] text-muted-foreground">
          В боте у родителя появится раздел «📚 Учёба»: расписание, посещаемость за месяц и сколько к оплате.
        </div>
      </Card>
      <Card className="flex flex-col gap-2.5">
        <CardTitle><Icon name="phone" size={20} /> Как родителю подключиться</CardTitle>
        {!link ? (
          <div className="text-[14px] text-muted-foreground">Telegram-бот ещё не подключён на сервере.</div>
        ) : (
          <>
            <div className="text-[14px]">Отправьте родителям этот текст (в чат группы или лично):</div>
            <div className="rounded-md bg-surface-2 px-3 py-2 text-[14px]">{parentText}</div>
            <Button
              size="sm"
              icon="copy"
              className="self-start"
              onClick={() => navigator.clipboard?.writeText(parentText).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}
            >
              {copied ? 'Скопировано' : 'Скопировать текст'}
            </Button>
            <div className="text-[13px] text-muted-foreground">Сообщения приходят только тем, кто подключил бота с номером, указанным у ученика как номер родителя.</div>
          </>
        )}
      </Card>
    </div>
  );
}
