import { cloneElement, isValidElement, useId, type ReactNode } from 'react';
import { Field as FieldRoot, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';

/* Поле формы для оставшихся частей оболочки на React; страницы — solid/shared/ui/fields.solid.tsx */

/** Поля, к которым подпись привязывается по id: тап по подписи ставит курсор в поле */
const LABELABLE: unknown[] = ['input', 'select', 'textarea', Input, Textarea, NativeSelect];

/**
 * Поле формы на shadcn Field: подпись (Label), само поле, подсказка или ошибка.
 * Одиночному полю ввода подпись привязывается через htmlFor/id; группа кнопок подписывается через aria-labelledby.
 */
export function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label?: ReactNode;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const uid = useId();
  const control = isValidElement<{ id?: string }>(children) && (LABELABLE.includes(children.type)) ? children : null;
  const controlId = control ? (control.props.id ?? uid) : undefined;
  const labelId = `${uid}-label`;
  return (
    <FieldRoot
      invalid={!!error}
      className={className}
      data-field-error={error ? '' : undefined}
      role={control ? undefined : 'group'}
      aria-labelledby={!control && label ? labelId : undefined}
    >
      {label && (
        <FieldLabel id={labelId} htmlFor={controlId}>
          {label}
        </FieldLabel>
      )}
      {control ? cloneElement(control, { id: controlId }) : children}
      {error ? <FieldError>{error}</FieldError> : hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </FieldRoot>
  );
}
