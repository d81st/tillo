import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { Button, ErrorState, Field, Sheet, SheetActions, Skeleton, Switch, useAction, useToast } from '../../../shared/ui';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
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
 * Ссылку магазин раздаёт клиентам — она открывает бота сразу на его каталоге.
 */
export default function TelegramOrdersSheet({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const manage = can('settings.manage');
  const data = usePolling(() => shopApi.getSettings<ShopOnlineSettings>(), 0);
  const { run, pending } = useAction();
  const s = data.data;

  const toggle = async (onlineOrders: boolean) => {
    const r = await run(() => shopApi.saveSettings<ShopOnlineSettings>({ onlineOrders }), { success: onlineOrders ? 'Заказы из Telegram включены' : 'Заказы из Telegram выключены' });
    if (r) data.refresh();
  };
  const copy = async () => {
    if (!s?.orderLink) return;
    try {
      await navigator.clipboard.writeText(s.orderLink);
      toast.success('Ссылка скопирована');
    } catch {
      toast.error('Не удалось скопировать — выделите ссылку вручную');
    }
  };
  const share = async () => {
    if (!s?.orderLink) return;
    if (navigator.share) await navigator.share({ title: 'Заказ через Telegram', url: s.orderLink }).catch(() => {});
    else await copy();
  };

  return (
    <Sheet title="Заказы из Telegram" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} cancelText="Готово" />}>
      {data.error && !s ? (
        <ErrorState message={data.error} onRetry={data.refresh} />
      ) : !s ? (
        <Skeleton lines={4} />
      ) : (
        <>
          {!s.telegramModule && <Alert>Включите модуль «Telegram-бот для клиентов» в Настройки → Модули — заказы приходят через него.</Alert>}
          {s.telegramModule && !s.botConfigured && <Alert>Бот ещё не подключён на сервере — заказы заработают, когда администратор системы подключит бота.</Alert>}
          <Switch
            checked={s.onlineOrders}
            disabled={!manage || pending || !s.telegramModule}
            onChange={toggle}
            label="Клиенты заказывают сами"
            description="Каталог → корзина → самовывоз или доставка. Заказ сразу появляется здесь с пометкой Telegram; оплату принимаете при выдаче."
          />
          {s.onlineOrders && s.orderLink && (
            <Field label="Ссылка для клиентов" hint="Отправьте в Instagram, WhatsApp, напечатайте QR-кодом. Ссылка открывает бота сразу на вашем каталоге.">
              <div className="flex gap-2">
                <Input type="text" readOnly value={s.orderLink} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 font-mono text-[13px]" />
                <Button tone="secondary" icon="copy" onClick={copy}>
                  <span className="max-[480px]:hidden">Копировать</span>
                </Button>
                <Button tone="secondary" icon="send" onClick={share} aria-label="Поделиться" />
              </div>
            </Field>
          )}
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] text-muted-foreground">
            <li>В боте видны товары на продажу, которые есть в наличии. Весовые товары заказываются только на кассе.</li>
            <li>Остаток списывается при оплате, как у обычного заказа; положить в корзину больше остатка нельзя.</li>
            <li>{s.deliveryModule ? 'Клиент выбирает самовывоз или доставку и пишет адрес.' : 'Сейчас только самовывоз. Доставка появится в боте, когда включите модуль «Доставка».'}</li>
            <li>Клиент получает сообщение, когда заказ оплачен, передан курьеру, вручён или отменён.</li>
            <li>О новом заказе бот пишет владельцу и администраторам, которые подключили Telegram в Настройки → Аккаунт.</li>
          </ul>
          {!manage && <div className="text-[13px] text-muted-foreground">Включает и выключает приём заказов тот, у кого есть право на настройки.</div>}
        </>
      )}
    </Sheet>
  );
}
