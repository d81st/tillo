/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Button, useToast } from '../../../solid/shared/ui';
import { botInvite, type TelegramInfo } from '../settings.telegram';
import * as settingsApi from '../settings.api';

/**
 * Настройки → Клуб: подключён ли бот для клиентов и ссылка, которую клуб даёт клиентам (как TelegramBot.tsx).
 * Живые данные (тема settings): модуль включили или выключили в другом окне — карточка обновится сама.
 */
export default function TelegramBotCard() {
  const info = createLiveQuery({ fetch: () => settingsApi.getTelegramInfo<TelegramInfo>(), topics: ['settings'] });
  const toast = useToast();
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error('Не удалось скопировать');
    }
  };
  return (
    <Show when={info.data()}>
      {(d) => (
        <Card class="flex flex-col gap-2.5">
          <CardTitle style={{ 'margin-bottom': 0 }}>
            <Icon name="send" size={20} /> Telegram-бот для клиентов
          </CardTitle>
          <Show
            when={d().enabled && d().link}
            fallback={
              <div class="text-muted-foreground" style={{ 'font-size': '14px' }}>
                Бот пока не подключён. Его подключает администратор системы: создаёт бота в @BotFather и добавляет токен в настройки сервера.
              </div>
            }
          >
            <div class="text-muted-foreground" style={{ 'font-size': '14px' }}>
              Клиент открывает бота, делится номером — и видит свой долг, срок возврата и историю оплат. Напоминания приходят сами: по воскресеньям в 10:00, в
              конце месяца, за день до срока и при каждом новом долге или оплате (клиент настраивает их в боте).
            </div>
            <div class="flex items-center justify-between gap-2" style={{ 'flex-wrap': 'wrap' }}>
              <a href={d().link!} target="_blank" rel="noreferrer" class="text-[16px] font-bold no-underline">
                @{d().username}
              </a>
              <div class="flex items-center gap-2" style={{ 'flex-wrap': 'wrap' }}>
                <Button tone="ghost" size="sm" icon="copy" onClick={() => copy(d().link!, 'Ссылка скопирована')}>
                  Ссылка
                </Button>
                <Button tone="secondary" size="sm" icon="send" onClick={() => copy(botInvite(d().link!), 'Текст для клиента скопирован')}>
                  Текст для клиента
                </Button>
              </div>
            </div>
            <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
              Клиент найдётся, только если в его карточке указан тот же номер телефона, что в Telegram.
            </div>
          </Show>
        </Card>
      )}
    </Show>
  );
}
