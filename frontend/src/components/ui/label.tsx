import * as React from 'react';
import { cn } from '@/lib/utils';
import { label as labelCls } from './classes';

/** Подпись поля shadcn: мелкие капсом; двойной клик не выделяет текст (как Radix Label) */
export const Label = React.forwardRef<HTMLLabelElement, React.LabelHTMLAttributes<HTMLLabelElement>>(({ className, onMouseDown, ...props }, ref) => (
  <label
    ref={ref}
    data-slot="label"
    className={cn(labelCls, className)}
    onMouseDown={(e) => {
      onMouseDown?.(e);
      if (!e.defaultPrevented && e.detail > 1) e.preventDefault();
    }}
    {...props}
  />
));
Label.displayName = 'Label';
