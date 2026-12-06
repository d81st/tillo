import { Toaster as SonnerToaster, type ToasterProps } from 'sonner';

/**
 * shadcn/ui обёртка над `sonner` Toaster.
 *
 * Конфигурация по умолчанию:
 * - `position="bottom-right"` — десктоп. На ширине <640px положение
 * переопределяется глобальными CSS-правилами в `src/index.css` (см. задачу 3.2).
 * - `richColors` — цветовое кодирование severities.
 * - `closeButton` — видимая кнопка закрытия с aria-label на каждом toast.
 * - `visibleToasts={3}` — лимит одновременно видимых toast; более старые
 * автоматически вытесняются в FIFO порядке.
 * - `expand={false}` — стак, а не вертикальное разворачивание.
 *
 * Монтируется ровно один раз в корне приложения — см. задачу 3.1.
 */
export function Toaster(props: ToasterProps) {
  return (
    <SonnerToaster
      position="bottom-right"
      richColors
      closeButton
      visibleToasts={3}
      expand={false}
      {...props}
    />
  );
}
