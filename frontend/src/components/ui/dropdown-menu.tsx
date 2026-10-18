import * as React from 'react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { cn } from '@/lib/utils';

/** Выпадающее меню shadcn (Radix DropdownMenu): стрелки, Enter, Esc, фокус возвращается на кнопку «⋯» */
export const DropdownMenu = DropdownMenuPrimitive.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;

export const DropdownMenuContent = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>
>(({ className, sideOffset = 6, align = 'end', ...props }, ref) => (
  <DropdownMenuPrimitive.Portal>
    <DropdownMenuPrimitive.Content ref={ref} sideOffset={sideOffset} align={align} collisionPadding={12} className={cn('z-100 max-w-[min(320px,calc(100vw_-_24px))] min-w-[220px] origin-[var(--radix-dropdown-menu-content-transform-origin)] animate-pop-in rounded-[14px] border border-border-strong bg-card p-1.5 shadow-[var(--shadow)]', className)} {...props} />
  </DropdownMenuPrimitive.Portal>
));
DropdownMenuContent.displayName = DropdownMenuPrimitive.Content.displayName;

export const DropdownMenuItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & { variant?: 'default' | 'destructive' }
>(({ className, variant = 'default', ...props }, ref) => (
  <DropdownMenuPrimitive.Item ref={ref} data-variant={variant} className={cn(
      'flex min-h-10 cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-[14px] font-semibold text-foreground outline-none select-none pointer-coarse:min-h-12 pointer-coarse:text-[15px] [&_svg]:flex-none [&_svg]:text-muted-foreground',
      'data-highlighted:bg-surface-2 data-disabled:pointer-events-none data-disabled:opacity-45 data-[variant=destructive]:text-money-out data-[variant=destructive]:[&_svg]:text-money-out data-[variant=destructive]:data-highlighted:bg-[var(--out-soft)]',
      className,
    )} {...props} />
));
DropdownMenuItem.displayName = DropdownMenuPrimitive.Item.displayName;

export const DropdownMenuLabel = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label>
>(({ className, ...props }, ref) => <DropdownMenuPrimitive.Label ref={ref} className={cn('truncate px-2.5 pt-1.5 pb-1 text-[12px] font-bold text-muted-foreground', className)} {...props} />);
DropdownMenuLabel.displayName = DropdownMenuPrimitive.Label.displayName;

export const DropdownMenuSeparator = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
>(({ className, ...props }, ref) => <DropdownMenuPrimitive.Separator ref={ref} className={cn('mx-0.5 my-1 h-px bg-border', className)} {...props} />);
DropdownMenuSeparator.displayName = DropdownMenuPrimitive.Separator.displayName;
