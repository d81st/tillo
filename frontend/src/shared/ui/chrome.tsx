import { useEffect, useState, type ReactNode } from 'react';
import { Badge as UiBadge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { formatAgo } from '../format';
import { Icon, type IconName } from '../icons';

export function Badge({
  tone = 'neutral',
  children,
  icon,
  className,
}: {
  tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info' | 'accent';
  children: ReactNode;
  icon?: IconName;
  className?: string;
}) {
  return (
    <UiBadge variant={tone} className={className}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </UiBadge>
  );
}

/** Строка «обновлено N сек назад» + кнопка обновления + действия раздела */
export function Toolbar({
  updatedAt,
  onRefresh,
  loading,
  fill,
  children,
}: {
  updatedAt: number | null;
  onRefresh: () => void;
  loading?: boolean;
  /** Много кнопок: перенесённые на телефоне строки кнопки делят поровну. Если в строке может остаться одна кнопка — не ставить */
  fill?: boolean;
  children?: ReactNode;
}) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, []);
  const [spinning, setSpinning] = useState(false);
  return (
    <div className="toolbar mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden!">
      <button
        type="button"
        className={cn('inline-flex min-h-10 items-center gap-1.5 px-1 lg:min-h-9 text-[13px] text-muted-foreground', (spinning || loading) && '[&_.icon]:animate-refresh')}
        onClick={async () => {
          setSpinning(true);
          try {
            await onRefresh();
          } finally {
            setSpinning(false);
          }
        }}
        aria-label="Обновить"
      >
        <Icon name="refresh" size={16} />
        <span>{updatedAt ? `обновлено ${formatAgo(Date.now() - updatedAt)}` : 'загрузка…'}</span>
      </button>
      <div className={cn('ml-auto flex flex-wrap gap-2', fill && '[&>[data-slot=button]]:flex-[1_1_auto]')}>{children}</div>
    </div>
  );
}
