import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, useAction, useToast } from '../../../shared/ui';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import * as platformApi from '../platform.api';

interface AlertsView {
  enabled: boolean;
  bot: boolean;
  group: boolean;
}

/**
 * Сообщения о сбоях сервера в группу Telegram: настроены ли, и пробное сообщение.
 * Настройка — переменные Render: TELEGRAM_BOT_TOKEN (бот) и ALERT_TELEGRAM_CHAT_ID (номер группы — команда /chatid в группе).
 */
export default function AlertsStatus() {
  const q = usePolling(() => platformApi.loadAlerts<AlertsView>(), 0);
  const { run, pending } = useAction();
  const toast = useToast();
  const v = q.data;
  if (!v) return null;

  const test = () =>
    run(async () => {
      const r = await platformApi.testAlert<{ ok: boolean; error?: string }>();
      if (r.ok) toast.success('Отправлено — проверьте группу в Telegram');
      else toast.error(r.error ?? 'Не отправилось');
    });

  if (!v.enabled) {
    return (
      <Alert variant="warning">
        <Icon name="bell" size={20} />
        <span>
          Сообщения о сбоях сервера выключены.{' '}
          {!v.bot
            ? 'Нет бота: задайте TELEGRAM_BOT_TOKEN в Render.'
            : 'Добавьте бота в группу, отправьте в ней /chatid и запишите полученный номер в ALERT_TELEGRAM_CHAT_ID в Render.'}
        </span>
      </Alert>
    );
  }
  return (
    <Card className="flex flex-wrap items-center justify-between gap-2 text-[14px]">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon name="bell" size={20} />
        Сообщения о сбоях сервера приходят в группу Telegram
      </span>
      <Button size="sm" icon="send" loading={pending} onClick={test}>
        Проверить
      </Button>
    </Card>
  );
}
