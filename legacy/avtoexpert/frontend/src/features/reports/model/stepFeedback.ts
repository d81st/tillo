import { isAxiosError } from 'axios';
import { create } from 'zustand';

/**
 * Связь кнопки «Далее» и ответа сервера с формой текущего шага: показать
 * ошибки у полей и прокрутить к первой.
 */
interface StepFeedbackState {
  /** Растёт при нажатии «Далее» на незаполненном шаге. */
  showErrorsTick: number;
  /** Ошибки сервера по полям формы (имена как в форме: `car_year`). */
  serverErrors: Record<string, string> | null;
  /** Разделы, из которых ушли с ошибками: их данные есть только в браузере. */
  unsavedSteps: number[];
  /** В форме открытого раздела что-то изменили после открытия. */
  currentDirty: boolean;
  requestShowErrors: () => void;
  setServerErrors: (errors: Record<string, string>) => void;
  clearServerErrors: () => void;
  markUnsaved: (step: number) => void;
  markSaved: (step: number) => void;
  clearUnsaved: () => void;
}

export const useStepFeedback = create<StepFeedbackState>((set) => ({
  showErrorsTick: 0,
  serverErrors: null,
  requestShowErrors: () => set((s) => ({ showErrorsTick: s.showErrorsTick + 1 })),
  setServerErrors: (serverErrors) => set({ serverErrors }),
  clearServerErrors: () => set({ serverErrors: null }),
  unsavedSteps: [],
  currentDirty: false,
  markUnsaved: (step) =>
    set((s) => (s.unsavedSteps.includes(step) ? s : { unsavedSteps: [...s.unsavedSteps, step] })),
  markSaved: (step) => set((s) => ({ unsavedSteps: s.unsavedSteps.filter((n) => n !== step) })),
  clearUnsaved: () => set({ unsavedSteps: [] }),
}));

/** carYear → car_year, analog1Price → analog1_price. */
const toFormName = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/**
 * Ошибки полей из ответа 400 сервера (`details.fieldErrors` от Zod) в именах
 * формы; `null`, если ответ не про поля.
 */
export function serverFieldErrors(error: unknown): Record<string, string> | null {
  // 400 — неверные поля, 409 — занятый номер заключения.
  if (!isAxiosError(error) || !error.response) return null;
  if (error.response.status !== 400 && error.response.status !== 409) return null;
  const fieldErrors = (error.response.data as { details?: { fieldErrors?: unknown } })?.details
    ?.fieldErrors;
  if (!fieldErrors || typeof fieldErrors !== 'object') return null;
  const result: Record<string, string> = {};
  for (const [key, messages] of Object.entries(fieldErrors as Record<string, unknown>)) {
    if (Array.isArray(messages) && typeof messages[0] === 'string') {
      result[toFormName(key)] = messages[0];
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Первое поле с ошибкой на странице: прокрутить к нему и поставить курсор —
 * тогда рядом появится облачко с текстом ошибки.
 */
export function scrollToFirstError(): void {
  requestAnimationFrame(() => {
    const target =
      document.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      document
        .querySelector<HTMLElement>('[role="alert"]')
        ?.closest<HTMLElement>('.group\\/field') ??
      null;
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const input = target.matches('input, textarea, button')
      ? target
      : target.querySelector<HTMLElement>(
          'input:not([type=hidden]), textarea, button[role=combobox]',
        );
    input?.focus({ preventScroll: true });
  });
}
