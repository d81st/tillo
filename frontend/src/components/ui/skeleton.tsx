import * as React from 'react';
import { cn } from '@/lib/utils';

/** Skeleton из shadcn: серая полоса с бегущим бликом, пока данные грузятся */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        'h-3.5 animate-shimmer rounded-[6px] bg-[linear-gradient(90deg,var(--surface-2)_0%,var(--surface-3)_50%,var(--surface-2)_100%)] bg-[length:200%_100%]',
        className,
      )}
      {...props}
    />
  );
}
