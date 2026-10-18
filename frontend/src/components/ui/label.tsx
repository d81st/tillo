import * as React from 'react';
import { cn } from '@/lib/utils';

/** Подпись поля shadcn: мелкие капсом; двойной клик не выделяет текст (как Radix Label) */
export const Label = React.forwardRef<HTMLLabelElement, React.LabelHTMLAttributes<HTMLLabelElement>>(({ className, onMouseDown, ...props }, ref) => (
  <label
    ref={ref}
    data-slot="label"
    className={cn('text-[11.5px] font-bold tracking-[0.04em] text-muted-foreground uppercase select-none', className)}
    onMouseDown={(e) => {
      onMouseDown?.(e);
      if (!e.defaultPrevented && e.detail > 1) e.preventDefault();
    }}
    {...props}
  />
));
Label.displayName = 'Label';
