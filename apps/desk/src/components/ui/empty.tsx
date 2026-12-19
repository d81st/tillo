import * as React from 'react';
import { cn } from '@/lib/utils';
import { empty, emptyContent, emptyDescription, emptyMedia, emptyTitle } from './classes';

/** Empty из shadcn: пустой список — значок, заголовок, пояснение и действие по центру */
export function Empty({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty" className={cn(empty, className)} {...props} />;
}

/** Значок в пунктирном кружке */
export function EmptyMedia({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="empty-media"
      className={cn(emptyMedia, className)}
      {...props}
    />
  );
}

export function EmptyTitle({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty-title" className={cn(emptyTitle, className)} {...props} />;
}

export function EmptyDescription({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty-description" className={cn(emptyDescription, className)} {...props} />;
}

export function EmptyContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="empty-content" className={cn(emptyContent, className)} {...props} />;
}
