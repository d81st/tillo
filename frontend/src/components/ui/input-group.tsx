import * as React from 'react';
import { cn } from '@/lib/utils';
import { inputGroup, inputGroupAddon, inputGroupInput } from './classes';

/**
 * InputGroup из shadcn: рамка поля, а внутри — само поле и подписи («сум», «%»).
 * Фокус подсвечивает всю рамку; ошибку красит Field ([data-slot=input-group]).
 */
export const InputGroup = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="group"
    data-slot="input-group"
    className={cn(inputGroup, className)}
    {...props}
  />
));
InputGroup.displayName = 'InputGroup';

/** Поле внутри группы: без своей рамки и подсветки — их рисует группа */
export const InputGroupInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    data-slot="input-group-control"
    className={cn(inputGroupInput, className)}
    {...props}
  />
));
InputGroupInput.displayName = 'InputGroupInput';

/** Подпись рядом с полем: «сум», «%», «дн.» */
export function InputGroupAddon({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span data-slot="input-group-addon" className={cn(inputGroupAddon, className)} {...props} />;
}
