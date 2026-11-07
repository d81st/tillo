import type { ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Skeleton as SkeletonBar } from '@/components/ui/skeleton';
import { Icon, type IconName } from '../icons';
import { Button } from './button';

/**
 * Заглушка, пока данные грузятся: несколько полос shadcn Skeleton разной длины; card — внутри карточки.
 * data-loading — чтобы списки растягивали заглушку на всю ширину ([&>[data-loading]]:col-span-full)
 */
export function Skeleton({ lines = 3, card: inCard }: { lines?: number; card?: boolean }) {
  const bars = Array.from({ length: lines }, (_, i) => <SkeletonBar key={i} style={{ width: `${90 - ((i * 17) % 40)}%` }} />);
  return inCard ? (
    <Card data-loading="" className="flex min-h-24 flex-col gap-2.5" aria-busy="true" aria-label="Загрузка">
      {bars}
    </Card>
  ) : (
    <div data-loading="" className="flex flex-col gap-2.5 py-1" aria-busy="true" aria-label="Загрузка">
      {bars}
    </div>
  );
}

export function SkeletonGrid({ count = 4, className = 'grid grid-cols-2 gap-2.5' }: { count?: number; className?: string }) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} card lines={3} />
      ))}
    </div>
  );
}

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

/** Ошибка загрузки — красная плашка shadcn Alert с кнопкой «Повторить» */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="danger" className="mb-3 flex-wrap items-center rounded-lg px-3.5 py-3 text-[16px] text-money-out [&_.icon]:mt-0 [&_[data-slot=button]_.icon]:text-current">
      <Icon name="alert" size={24} />
      <div className="min-w-40 flex-1 text-foreground">{message}</div>
      {onRetry && (
        <Button tone="secondary" size="sm" icon="refresh" onClick={onRetry}>
          Повторить
        </Button>
      )}
    </Alert>
  );
}
