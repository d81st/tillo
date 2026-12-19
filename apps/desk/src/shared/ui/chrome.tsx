import type { ReactNode } from 'react';
import { Badge as UiBadge } from '@/components/ui/badge';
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

