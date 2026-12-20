import type { ReactNode } from 'react';
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Icon, type IconName } from '../icons';

export function EmptyState({ icon = 'inbox', title, text, action }: { icon?: IconName; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <Empty>
      <EmptyMedia>
        <Icon name={icon} size={32} />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {text && <EmptyDescription>{text}</EmptyDescription>}
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}
