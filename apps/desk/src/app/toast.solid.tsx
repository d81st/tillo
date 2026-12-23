import { Toaster as Sonner, toast as sonner } from 'solid-sonner';
import type { ToastApi } from '../shared/ui/feedback.types';
import { createMediaQuery } from '../solid/shared/hooks';
import { Icon } from '../solid/shared/icons.solid';

/** Уведомления (Sonner, версия для Solid): одинаковые ошибки не дублируются */
export const toast: ToastApi = {
  success: (t) => sonner.success(t, { duration: 2800 }),
  error: (t) => sonner.error(t, { id: `err:${t}`, duration: 5000 }),
  fix: (t, label, onClick) => sonner.error(t, { id: `err:${t}`, duration: 9000, action: { label, onClick } }),
  info: (t) => sonner.info(t, { duration: 2800 }),
  action: (t, label, onClick) => sonner.success(t, { duration: 7000, action: { label, onClick } }),
};

/**
 * Место уведомлений: на телефоне сверху, на компьютере справа внизу. Цвета и шрифт — переменными самого Sonner
 * (его стили подключаются вне слоёв).
 * data-kb-top-layer: открытое окно (Kobalte) отключает всё снаружи, но не уведомления — иначе «Отменить» и «Открыть смену»
 * не нажимались бы, а нажатие закрывало бы окно с чеком (учебник, глава 64).
 */
export function Toaster() {
  const desktop = createMediaQuery('(min-width: 1024px)');
  return (
    <div data-kb-top-layer class="pointer-events-auto contents">
      <Sonner
        class="gc-toaster"
        visibleToasts={3}
        gap={8}
        position={desktop() ? 'bottom-right' : 'top-center'}
        offset={24}
        mobileOffset={{ top: 'calc(env(safe-area-inset-top, 0px) + 10px)', left: 12, right: 12 }}
        icons={{
          success: <Icon name="check" size={16} />,
          error: <Icon name="alert" size={16} class="text-money-out" />,
          info: <Icon name="inbox" size={16} />,
        }}
        toastOptions={{
          style: { 'font-family': 'var(--font-body)', 'font-weight': 500, 'font-size': '15px', 'box-shadow': 'var(--shadow)' },
          // Галочка успеха — зелёная (цвет на обёртке значка, как задумано у Sonner)
          classes: { success: '[&_[data-icon]]:text-money-in' },
        }}
        style={{
          '--normal-bg': 'var(--surface-3)',
          '--normal-text': 'var(--text)',
          '--normal-border': 'var(--border-strong)',
          '--border-radius': '12px',
          '--width': '420px',
        }}
      />
    </div>
  );
}
