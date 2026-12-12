import * as React from 'react';
import { cn } from '@/lib/utils';
import { inputBase } from './classes';

export { inputBase } from './classes';

/** Поле ввода shadcn в нашем оформлении (текст, пароль, телефон, время, поиск) */
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, type, ...props }, ref) => (
  <input ref={ref} type={type} data-slot="input" className={cn(inputBase, className)} {...props} />
));
Input.displayName = 'Input';
