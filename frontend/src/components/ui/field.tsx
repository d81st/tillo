import * as React from 'react';
import { cn } from '@/lib/utils';
import { Label } from './label';
import { fieldDescription, fieldError, fieldInvalid, fieldRoot } from './classes';

/**
 * Field из shadcn: подпись, само поле, подсказка или ошибка — столбиком.
 * data-invalid — поле с ошибкой: рамка полей внутри красная (включая группы — сумму и степперы — и дату).
 */
export const Field = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & { invalid?: boolean }>(({ className, invalid, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="field"
    data-invalid={invalid || undefined}
    className={cn(fieldRoot, invalid && fieldInvalid, className)}
    {...props}
  />
));
Field.displayName = 'Field';

export const FieldLabel = Label;

/** Подсказка под полем */
export const FieldDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(({ className, ...props }, ref) => (
  <p ref={ref} data-slot="field-description" className={cn(fieldDescription, className)} {...props} />
));
FieldDescription.displayName = 'FieldDescription';

/** Текст ошибки под полем; читалка экрана объявляет его сразу */
export const FieldError = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(({ className, ...props }, ref) => (
  <p ref={ref} role="alert" data-slot="field-error" className={cn(fieldError, className)} {...props} />
));
FieldError.displayName = 'FieldError';
