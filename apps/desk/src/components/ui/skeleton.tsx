import * as React from 'react';
import { cn } from '@/lib/utils';
import { skeletonBar } from './classes';

/** Skeleton из shadcn: серая полоса с бегущим бликом, пока данные грузятся */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="skeleton"
      className={cn(skeletonBar, className)}
      {...props}
    />
  );
}
