import type { CSSProperties } from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { Icon } from '@/shared/icons';

/**
 * Уведомления shadcn (Sonner) в наших цветах и шрифте.
 * Стили Sonner подключаются вне слоёв, поэтому цвета задаём его же переменными, а не классами.
 */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      className="gc-toaster"
      visibleToasts={3}
      gap={8}
      icons={{
        success: <Icon name="check" size={16} className="gc-toast-ic is-success" />,
        error: <Icon name="alert" size={16} className="gc-toast-ic is-error" />,
        info: <Icon name="inbox" size={16} className="gc-toast-ic" />,
      }}
      toastOptions={{
        style: { fontFamily: 'var(--font-body)', fontWeight: 500, fontSize: 15, boxShadow: 'var(--shadow)' },
      }}
      style={
        {
          '--normal-bg': 'var(--surface-3)',
          '--normal-text': 'var(--text)',
          '--normal-border': 'var(--border-strong)',
          '--border-radius': '12px',
          '--width': '420px',
        } as CSSProperties
      }
      {...props}
    />
  );
}
