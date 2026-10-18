import * as React from 'react';
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { cn } from '@/lib/utils';

/** Группа переключателей shadcn (Radix ToggleGroup) — наш «сегментированный» выбор: стрелки, Home/End, роли */
export const ToggleGroup = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root>
>(({ className, ...props }, ref) => (
  <ToggleGroupPrimitive.Root
    ref={ref}
    className={cn('inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[12px] border border-border bg-card p-[3px] [scrollbar-width:none]', className)}
    {...props}
  />
));
ToggleGroup.displayName = ToggleGroupPrimitive.Root.displayName;

export const ToggleGroupItem = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item>
>(({ className, ...props }, ref) => (
  <ToggleGroupPrimitive.Item
    ref={ref}
    className={cn(
      'inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-[9px] px-3 text-[14px] font-semibold whitespace-nowrap text-muted-foreground [transition:background_0.2s,color_0.2s,border-color_0.2s]',
      'hover:not-data-[state=on]:text-foreground disabled:opacity-40 data-[state=on]:bg-primary data-[state=on]:text-white data-[state=on]:shadow-[0_8px_24px_-12px_rgba(79,140,255,0.9)]',
      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
      className,
    )}
    {...props}
  />
));
ToggleGroupItem.displayName = ToggleGroupPrimitive.Item.displayName;
