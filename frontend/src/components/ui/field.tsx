import * as React from 'react';
import { cn } from '@/lib/utils';
import { Label } from './label';

/**
 * Field из shadcn: подпись, само поле, подсказка или ошибка — столбиком.
 * data-invalid — поле с ошибкой: рамка полей внутри красная (включая группы — сумму и степперы — и дату).
 */
export const Field = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & { invalid?: boolean }>(({ className, invalid, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="field"
    data-invalid={invalid || undefined}
    className={cn(
      'flex flex-col gap-1.5',
      invalid &&
        '[&_input]:border-money-out! [&_select]:border-money-out! [&_textarea]:border-money-out! [&_[data-slot=input-group]]:border-money-out! [&_[data-slot=date-picker]]:border-money-out [&_[data-slot=time-picker]]:border-money-out',
      className,
    )}
    {...props}
  />
));
Field.displayName = 'Field';

export const FieldLabel = Label;

/** Подсказка под полем */
export const FieldDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(({ className, ...props }, ref) => (
  <p ref={ref} data-slot="field-description" className={cn('text-[12px] text-faint', className)} {...props} />
));
FieldDescription.displayName = 'FieldDescription';

/** Текст ошибки под полем; читалка экрана объявляет его сразу */
export const FieldError = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(({ className, ...props }, ref) => (
  <p ref={ref} role="alert" data-slot="field-error" className={cn('text-[13px] text-money-out', className)} {...props} />
));
FieldError.displayName = 'FieldError';
