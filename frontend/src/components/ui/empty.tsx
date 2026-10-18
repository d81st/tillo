import * as React from 'react';
import { cn } from '@/lib/utils';

/** Empty из shadcn: пустой список — значок, заголовок, пояснение и действие по центру */
export function Empty({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty" className={cn('flex flex-col items-center gap-2 px-4 py-9 text-center', className)} {...props} />;
}

/** Значок в пунктирном кружке */
export function EmptyMedia({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="empty-media"
      className={cn(
        'grid size-16 place-items-center rounded-full border border-dashed border-border-strong bg-[radial-gradient(circle_at_50%_35%,var(--surface-3),var(--surface-2))] text-primary',
        className,
      )}
      {...props}
    />
  );
}

export function EmptyTitle({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty-title" className={cn('font-extrabold', className)} {...props} />;
}

export function EmptyDescription({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty-description" className={cn('max-w-80 text-[14px] text-muted-foreground', className)} {...props} />;
}

export function EmptyContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty-content" className={cn('mt-1.5', className)} {...props} />;
}
