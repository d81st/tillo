import { createElement, type ReactElement } from 'react';
import {
  type FieldErrors,
  type FieldValues,
  type Path,
  type RegisterOptions,
  type UseFormRegisterReturn,
  useFormContext,
  useFormState,
} from 'react-hook-form';
import { FIELD_ERROR_BUBBLE } from '@/components/ui/form';

/**
 * Per-field registration hook that isolates input rendering from the rest of the
 * Managed_Form.
 *
 * The hook returns react-hook-form's uncontrolled `register` props, so typing in a
 * field never triggers a parent `setState`: React batches the native DOM update in
 * the same microtask and the caret position is preserved. Because no
 * external `value` prop is attached and sibling fields are not read through a
 * root-level `watch`, changing one field does not re-render unrelated siblings.
 *
 * Error display is intentionally delegated to the sibling {@link FieldError} helper,
 * which subscribes to `useFormState({ control, name })` scoped to a single field.
 * That keeps validation-result rendering confined to the error element and
 * out of the input's render path, so an async validator resolving never overwrites
 * the user's current input.
 *
 * Must be called inside a `<FormProvider>` (react-hook-form context).
 *
 * @param name - Field path, e.g. `"report_number"` or `"repair_works.2.price"`.
 * @param options - Standard react-hook-form `RegisterOptions`.
 * @returns The `register` props to spread onto a native input/select/textarea.
 */
export function useIsolatedField<TFieldValues extends FieldValues = FieldValues>(
  name: Path<TFieldValues>,
  options?: RegisterOptions<TFieldValues, Path<TFieldValues>>,
): UseFormRegisterReturn<Path<TFieldValues>> {
  const { register } = useFormContext<TFieldValues>();
  return register(name, options);
}

/**
 * Resolves the validation message for a (possibly nested) field path out of
 * react-hook-form's `errors` tree. Supports dotted paths and array indices, e.g.
 * `"repair_works.2.price"`.
 */
function getFieldErrorMessage(errors: FieldErrors, name: string): string | undefined {
  let current: unknown = errors;

  for (const segment of name.split('.')) {
    if (current == null || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }

  if (
    current != null &&
    typeof current === 'object' &&
    'message' in current &&
    typeof (current as { message?: unknown }).message === 'string'
  ) {
    return (current as { message: string }).message;
  }

  return undefined;
}

export interface FieldErrorProps {
  /** Field path matching the one passed to {@link useIsolatedField}. */
  name: string;
  /** Optional class override for the rendered message element. */
  className?: string;
}

/**
 * Localized error display for a single field.
 *
 * Subscribes to `useFormState({ control, name })`, so it re-renders only when the
 * referenced field's validation state changes — never on sibling field edits.
 * Renders nothing when the field has no error message.
 *
 * Must be rendered inside a `<FormProvider>` (react-hook-form context).
 */
/** Текст ошибки поля; подписка только на это поле. */
export function useFieldErrorMessage(name: string): string | undefined {
  const { control } = useFormContext();
  const { errors, touchedFields, isSubmitted } = useFormState({ control, name });
  const message = getFieldErrorMessage(errors, name);
  if (!message) return undefined;
  // Ошибка видна после ухода из поля или после «Далее»; новая пустая строка
  // шага 4 и только что открытая форма не подсвечиваются.
  const isServer = getAtPath(errors, name, 'type') === 'server';
  return isSubmitted || isServer || getAtPath(touchedFields, name) === true ? message : undefined;
}

/** Значение по пути `a.0.b` в дереве состояний react-hook-form. */
function getAtPath(tree: unknown, path: string, leaf?: string): unknown {
  let current: unknown = tree;
  for (const segment of [...path.split('.'), ...(leaf ? [leaf] : [])]) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function FieldError({ name, className }: FieldErrorProps): ReactElement | null {
  const message = useFieldErrorMessage(name);

  if (!message) {
    return null;
  }

  return createElement(
    'p',
    {
      role: 'alert',
      // Облачко: родитель поля должен быть `relative group/field`.
      className: className ?? FIELD_ERROR_BUBBLE,
    },
    message,
  );
}
