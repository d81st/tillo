import { useEffect, useRef } from 'react';
import { type Control, type FieldValues, useWatch } from 'react-hook-form';

/** Отложенные записи всех смонтированных форм; см. {@link flushStoreSync}. */
const pendingFlushers = new Set<() => void>();

/**
 * Сразу записывает в store значения, которые ещё ждут debounce. Вызывать
 * перед чтением store по нажатию кнопки («Далее»): иначе последнее введённое
 * значение (меньше `delay` назад) не попадёт в сохранение.
 */
export function flushStoreSync(): void {
  for (const flush of pendingFlushers) flush();
}

/**
 * Хук для debounced-синхронизации данных формы с Zustand store.
 * Заменяет паттерн useWatch + useEffect, снижая частоту обновлений store.
 *
 * @param control - Control объект из react-hook-form
 * @param setter - Функция-сеттер Zustand store
 * @param delay - Задержка debounce в мс (default: 300)
 */
export function useDebouncedStoreSync<T extends FieldValues>(
  control: Control<T>,
  setter: (data: T) => void,
  delay: number = 300,
): void {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<T | null>(null);
  const watchedValues = useWatch({ control });

  // Немедленная запись по запросу (flushStoreSync перед сохранением шага).
  // При размонтировании не пишем: пустая форма, показанная до загрузки
  // заключения, затёрла бы загруженные данные.
  useEffect(() => {
    const flush = () => {
      if (pendingRef.current === null) return;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
      setter(pendingRef.current);
      pendingRef.current = null;
    };
    pendingFlushers.add(flush);
    return () => {
      pendingFlushers.delete(flush);
    };
  }, [setter]);

  useEffect(() => {
    if (watchedValues && Object.keys(watchedValues).length > 0) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }

      pendingRef.current = watchedValues as T;
      timerRef.current = setTimeout(() => {
        setter(watchedValues as T);
        pendingRef.current = null;
        timerRef.current = null;
      }, delay);
    }

    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, [watchedValues, setter, delay]);
}
