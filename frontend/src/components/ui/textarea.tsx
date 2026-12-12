import * as React from 'react';
import { cn } from '@/lib/utils';
import { inputBase } from './input';
import { textarea } from './classes';

/** Многострочное поле shadcn: тянется по высоте вручную */
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} data-slot="textarea" className={cn(inputBase, textarea, className)} {...props} />
));
Textarea.displayName = 'Textarea';
