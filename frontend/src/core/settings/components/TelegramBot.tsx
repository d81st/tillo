import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, useToast } from '../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import * as settingsApi from '../settings.api';

export interface TelegramInfo {
  enabled: boolean;
  /** Бот подключён на сервере (токен есть), даже если у клуба модуль выключен */
  configured: boolean;
  username: string | null;
  link: string | null;
}

export function useTelegramInfo() {
  return usePolling(() => settingsApi.getTelegramInfo<TelegramInfo>(), 0);
}

/** Текст для клиента: где смотреть свой долг */
export function botInvite(link: string): string {
  return `Свой долг, историю оплат и напоминания можно смотреть в Telegram: ${link} — нажмите «Старт» и поделитесь номером телефона.`;
}

/** Настройки → Клуб: подключён ли бот для клиентов и ссылка, которую клуб даёт клиентам */
export default function TelegramBotCard() {
  const info = useTelegramInfo();
  const toast = useToast();
  const d = info.data;
  if (!d) return null;
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error('Не удалось скопировать');
    }
  };
  return (
    <Card className="flex flex-col gap-2.5">
      <CardTitle style={{ marginBottom: 0 }}>
        <Icon name="send" size={20} /> Telegram-бот для клиентов
      </CardTitle>
      {d.enabled && d.link ? (
        <>
          <div className="text-muted-foreground" style={{ fontSize: 14 }}>
            Клиент открывает бота, делится номером — и видит свой долг, срок возврата и историю оплат. Напоминания приходят сами: по воскресеньям в 10:00, в
            конце месяца, за день до срока и при каждом новом долге или оплате (клиент настраивает их в боте).
          </div>
          <div className="flex items-center justify-between gap-2" style={{ flexWrap: 'wrap' }}>
            <a href={d.link} target="_blank" rel="noreferrer" className="text-[16px] font-bold no-underline">
              @{d.username}
            </a>
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <Button tone="ghost" size="sm" icon="copy" onClick={() => copy(d.link!, 'Ссылка скопирована')}>
                Ссылка
              </Button>
              <Button tone="secondary" size="sm" icon="send" onClick={() => copy(botInvite(d.link!), 'Текст для клиента скопирован')}>
                Текст для клиента
              </Button>
            </div>
          </div>
          <div className="text-muted-foreground" style={{ fontSize: 13 }}>Клиент найдётся, только если в его карточке указан тот же номер телефона, что в Telegram.</div>
        </>
      ) : (
        <div className="text-muted-foreground" style={{ fontSize: 14 }}>
          Бот пока не подключён. Его подключает администратор системы: создаёт бота в @BotFather и добавляет токен в настройки сервера.
        </div>
      )}
    </Card>
  );
}
