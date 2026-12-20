/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Button, useAction, useToast } from '../../../solid/shared/ui';
import { Alert, Card } from '../../../solid/components/ui/parts.solid';
import { rpc } from '../../../shared/rpc';

/**
 * Сообщения о сбоях сервера в группу Telegram: настроены ли, и пробное сообщение.
 * Настройка — переменные Render: TELEGRAM_BOT_TOKEN (бот) и ALERT_TELEGRAM_CHAT_ID (номер группы — команда /chatid в группе).
 */
export default function AlertsStatus() {
  const q = createLiveQuery({ queryKey: ['platform.alerts'], fetch: () => rpc.platform.alerts() });
  const { run, pending } = useAction();
  const toast = useToast();

  const test = () =>
    run(async () => {
      const r = await rpc.platform.testAlert();
      if (r.ok) toast.success('Отправлено — проверьте группу в Telegram');
      else toast.error(r.error ?? 'Не отправилось');
    });

  return (
    <Show when={q.data()}>
      {(v) => (
        <Show
          when={v().enabled}
          fallback={
            <Alert variant="warning">
              <Icon name="bell" size={20} />
              <span>
                Сообщения о сбоях сервера выключены.{' '}
                {!v().bot
                  ? 'Нет бота: задайте TELEGRAM_BOT_TOKEN в Render.'
                  : 'Добавьте бота в группу, отправьте в ней /chatid и запишите полученный номер в ALERT_TELEGRAM_CHAT_ID в Render.'}
              </span>
            </Alert>
          }
        >
          <Card class="flex flex-wrap items-center justify-between gap-2 text-[14px]">
            <span class="flex items-center gap-2 text-muted-foreground">
              <Icon name="bell" size={20} />
              Сообщения о сбоях сервера приходят в группу Telegram
            </span>
            <Button size="sm" icon="send" loading={pending()} onClick={test}>
              Проверить
            </Button>
          </Card>
        </Show>
      )}
    </Show>
  );
}
