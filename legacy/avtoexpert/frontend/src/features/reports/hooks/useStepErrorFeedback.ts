import { useEffect, useRef } from 'react';
import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { notify } from '@/shared/notifications/notify';
import { scrollToFirstError, useStepFeedback } from '../model/stepFeedback';

/**
 * Подключает форму шага к «Далее» и к ответу сервера: по нажатию «Далее» на
 * незаполненном шаге проверяет все поля (и нетронутые тоже) и прокручивает к
 * первой ошибке; ошибки сервера ставит у соответствующих полей. Сообщает,
 * изменялась ли форма.
 */
const noop = () => {};

export function useStepErrorFeedback<T extends FieldValues>(form: UseFormReturn<T>): void {
  const tick = useStepFeedback((s) => s.showErrorsTick);
  const serverErrors = useStepFeedback((s) => s.serverErrors);
  const seenTick = useRef(tick);

  // Изменена ли форма: переход из неизменённого раздела с ошибками не делает
  // его «не сохранённым».
  // `isDirty` здесь не подходит: пустое поле без значения по умолчанию оно
  // считает изменённым. Смотрим на поля, которые действительно трогали.
  const isDirty = Object.keys(form.formState.dirtyFields).length > 0;
  useEffect(() => {
    useStepFeedback.setState({ currentDirty: isDirty });
  }, [isDirty]);
  useEffect(() => () => useStepFeedback.setState({ currentDirty: false }), []);

  useEffect(() => {
    if (tick === seenTick.current) return;
    seenTick.current = tick;
    // handleSubmit, а не trigger: форма помечается отправленной, и ошибки
    // видны во всех полях, в том числе нетронутых.
    void form
      .handleSubmit(noop, noop)()
      .then(() => {
        notify.warning('Заполните или исправьте отмеченные поля');
        scrollToFirstError();
      });
  }, [tick, form]);

  useEffect(() => {
    if (!serverErrors) return;
    for (const [name, message] of Object.entries(serverErrors)) {
      form.setError(name as Path<T>, { type: 'server', message }, { shouldFocus: false });
    }
    useStepFeedback.getState().clearServerErrors();
    scrollToFirstError();
  }, [serverErrors, form]);
}
