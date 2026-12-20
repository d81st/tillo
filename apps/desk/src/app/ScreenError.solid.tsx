import { Button } from '../solid/shared/ui';
import { Alert } from '../solid/components/ui/parts.solid';

/**
 * Ошибка отрисовки не гасит всё приложение: вместо пустого экрана — сообщение и «Попробовать снова».
 * full — на весь экран (ошибка вне раздела), иначе — на месте раздела, а меню и шапка остаются.
 */
export function ScreenError(props: { error: unknown; reset: () => void; full?: boolean }) {
  console.error('[ui]', props.error);
  const message = () => (props.error instanceof Error ? props.error.message : String(props.error));
  return (
    <div class={props.full ? 'grid min-h-dvh place-items-center p-4' : 'py-4'}>
      <Alert variant="danger" class="flex max-w-[480px] flex-col gap-3">
        <div>
          <b>Экран не смог отрисоваться</b>
          <div class="mt-1 text-[14px] text-muted-foreground">Данные не потеряны. Попробуйте снова или обновите страницу.</div>
          <div class="mt-1 text-[12px] [overflow-wrap:anywhere] text-muted-foreground">{message()}</div>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button tone="secondary" size="sm" icon="refresh" onClick={() => props.reset()}>
            Попробовать снова
          </Button>
          <Button tone="ghost" size="sm" onClick={() => window.location.reload()}>
            Обновить страницу
          </Button>
        </div>
      </Alert>
    </div>
  );
}
