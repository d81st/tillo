import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * InputGroup из shadcn: рамка поля, а внутри — само поле и подписи («сум», «%»).
 * Фокус подсвечивает всю рамку; ошибку красит Field ([data-slot=input-group]).
 */
export const InputGroup = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="group"
    data-slot="input-group"
    className={cn(
      'relative flex min-h-[var(--tap)] w-full min-w-0 items-center rounded-md border border-border bg-surface-2 [transition:border-color_0.15s,box-shadow_0.15s] focus-within:border-primary focus-within:shadow-[0_0_0_3px_var(--accent-soft)]',
      className,
    )}
    {...props}
  />
));
InputGroup.displayName = 'InputGroup';

/** Поле внутри группы: без своей рамки и подсветки — их рисует группа */
export const InputGroupInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    data-slot="input-group-control"
    className={cn('min-h-[calc(var(--tap)-2px)] w-full min-w-0 flex-1 border-0 bg-transparent px-3 py-2.5 outline-none placeholder:text-faint', className)}
    {...props}
  />
));
InputGroupInput.displayName = 'InputGroupInput';

/** Подпись рядом с полем: «сум», «%», «дн.» */
export function InputGroupAddon({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span data-slot="input-group-addon" className={cn('text-[14px] text-muted-foreground', className)} {...props} />;
}
