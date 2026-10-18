import * as React from 'react';
import { cn } from '@/lib/utils';

/** Общий вид полей ввода: высота под палец, заметный фокус, ошибку подсвечивает Field */
export const inputBase =
  'w-full min-h-[var(--tap)] rounded-md border border-border bg-surface-2 px-3 py-2.5 outline-none [transition:border-color_0.15s,box-shadow_0.15s] placeholder:text-faint focus:border-primary focus:shadow-[0_0_0_3px_var(--accent-soft)]';

/** Поле ввода shadcn в нашем оформлении (текст, пароль, телефон, время, поиск) */
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, type, ...props }, ref) => (
  <input ref={ref} type={type} data-slot="input" className={cn(inputBase, className)} {...props} />
));
Input.displayName = 'Input';
