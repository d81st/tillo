/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Alert, Input } from '../../../solid/components/ui/parts.solid';
import { Button, ErrorState, Field, Sheet, SheetActions, Skeleton, Switch, useAction, useToast } from '../../../solid/shared/ui';
import * as shopApi from '../shop.api';

interface ShopOnlineSettings {
  onlineOrders: boolean;
  telegramModule: boolean;
  deliveryModule: boolean;
  botConfigured: boolean;
  orderLink: string | null;
}

/**
 * Заказы из Telegram: клиент сам собирает корзину в боте, заказ появляется в «Магазине» с пометкой Telegram.
 * Ссылку магазин раздаёт клиентам — она открывает бота сразу на его каталоге. Живые данные: приём заказов включили
 * на другом устройстве или включили модуль бота/доставки в настройках — окно показывает это сразу.
 */
export default function TelegramOrdersSheet(props: { onClose: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const manage = () => can('settings.manage');
  const data = createLiveQuery({ fetch: () => shopApi.getSettings<ShopOnlineSettings>(), topics: ['shop', 'settings'] });
  const { run, pending } = useAction();

  const toggle = async (onlineOrders: boolean) => {
    const r = await run(() => shopApi.saveSettings<ShopOnlineSettings>({ onlineOrders }), { success: onlineOrders ? 'Заказы из Telegram включены' : 'Заказы из Telegram выключены' });
    if (r) void data.refresh();
  };
  const copy = async () => {
    const link = data.data()?.orderLink;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Ссылка скопирована');
    } catch {
      toast.error('Не удалось скопировать — выделите ссылку вручную');
    }
  };
  const share = async () => {
    const link = data.data()?.orderLink;
    if (!link) return;
    if (navigator.share) await navigator.share({ title: 'Заказ через Telegram', url: link }).catch(() => {});
    else await copy();
  };

  return (
    <Sheet title="Заказы из Telegram" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} cancelText="Готово" />}>
      <Show when={!(data.error() && !data.data())} fallback={<ErrorState message={data.error()} onRetry={data.refresh} />}>
        <Show when={data.data()} fallback={<Skeleton lines={4} />}>
          {(s) => (
            <>
              <Show when={!s().telegramModule}>
                <Alert>Включите модуль «Telegram-бот для клиентов» в Настройки → Модули — заказы приходят через него.</Alert>
              </Show>
              <Show when={s().telegramModule && !s().botConfigured}>
                <Alert>Бот ещё не подключён на сервере — заказы заработают, когда администратор системы подключит бота.</Alert>
              </Show>
              <Switch
                checked={s().onlineOrders}
                disabled={!manage() || pending() || !s().telegramModule}
                onChange={(v) => void toggle(v)}
                label="Клиенты заказывают сами"
                description="Каталог → корзина → самовывоз или доставка. Заказ сразу появляется здесь с пометкой Telegram; оплату принимаете при выдаче."
              />
              <Show when={s().onlineOrders && s().orderLink}>
                <Field label="Ссылка для клиентов" hint="Отправьте в Instagram, WhatsApp, напечатайте QR-кодом. Ссылка открывает бота сразу на вашем каталоге.">
                  <div class="flex gap-2">
                    <Input type="text" readOnly value={s().orderLink ?? ''} onFocus={(e) => e.currentTarget.select()} class="min-w-0 flex-1 font-mono text-[13px]" />
                    <Button tone="secondary" icon="copy" onClick={() => void copy()}>
                      <span class="max-[480px]:hidden">Копировать</span>
                    </Button>
                    <Button tone="secondary" icon="send" onClick={() => void share()} aria-label="Поделиться" />
                  </div>
                </Field>
              </Show>
              <ul class="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] text-muted-foreground">
                <li>В боте видны товары на продажу, которые есть в наличии. Весовые товары заказываются только на кассе.</li>
                <li>Остаток списывается при оплате, как у обычного заказа; положить в корзину больше остатка нельзя.</li>
                <li>{s().deliveryModule ? 'Клиент выбирает самовывоз или доставку и пишет адрес.' : 'Сейчас только самовывоз. Доставка появится в боте, когда включите модуль «Доставка».'}</li>
                <li>Клиент получает сообщение, когда заказ оплачен, передан курьеру, вручён или отменён.</li>
                <li>О новом заказе бот пишет владельцу и администраторам, которые подключили Telegram в Настройки → Аккаунт.</li>
              </ul>
              <Show when={!manage()}>
                <div class="text-[13px] text-muted-foreground">Включает и выключает приём заказов тот, у кого есть право на настройки.</div>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </Sheet>
  );
}
