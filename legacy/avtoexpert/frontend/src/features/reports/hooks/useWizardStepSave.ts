import { useRef } from 'react';
import { draftAutosave } from '../model/draftAutosave';
import { serverFieldErrors, useStepFeedback } from '../model/stepFeedback';
import { useFormStore } from '../model/useFormStore';
import type { Step2Data, Step3Data, Step4Data, Step5Data } from '../types';
import { flushStoreSync } from './useDebouncedStoreSync';
import type { UseReportWizardReturn } from './useReportWizard';

interface UseWizardStepSaveParams {
  wizard: UseReportWizardReturn;
  isValid: boolean;
}

interface UseWizardStepSaveReturn {
  handleSaveAndNext: () => void;
  handleGoToStep: (step: number) => void;
  mutationError: string | null;
  resetErrors: () => void;
  isSaving: boolean;
}

interface LastSavedSnapshots {
  step2?: Step2Data;
  step3?: Step3Data;
  step4?: Step4Data;
  step5?: Step5Data;
}

/**
 * Локальный deep-equal сравниватель для JSON-подобных значений шагов формы.
 *
 * Поддерживает примитивы, массивы и обычные объекты — этого достаточно для
 * сравнения `step2/step3/step4/step5` (в формах нет Date/Map/Set/RegExp).
 * Не вводит новых рантайм-зависимостей.
 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) {
    return false;
  }
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') {
    // Покрывает NaN === NaN; остальные примитивы уже отсечены `a === b`.
    return Number.isNaN(a as number) && Number.isNaN(b as number);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const aObj = a as Record<string, unknown>;
  const bObj = b as Record<string, unknown>;
  const aKeys = Object.keys(aObj);
  const bKeys = Object.keys(bObj);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.hasOwn(bObj, key)) return false;
    if (!deepEqual(aObj[key], bObj[key])) return false;
  }
  return true;
}

export function useWizardStepSave({
  wizard,
  isValid,
}: UseWizardStepSaveParams): UseWizardStepSaveReturn {
  // Снапшоты последних успешно отправленных значений шагов.
  // При первом переходе snapshot отсутствует (undefined) → deepEqual возвращает
  // `false` и мутация выполняется — текущее поведение сохраняется.
  const lastSavedRef = useRef<LastSavedSnapshots>({});

  const {
    currentStep,
    createMutation,
    saveStep1Mutation,
    reportId,
    saveStep2Mutation,
    saveStep3Mutation,
    saveStep4Mutation,
    saveStep5Mutation,
    handleNext,
    goToStep,
  } = wizard;

  const isSaving =
    createMutation.isPending ||
    saveStep1Mutation.isPending ||
    saveStep2Mutation.isPending ||
    saveStep3Mutation.isPending ||
    saveStep4Mutation.isPending ||
    saveStep5Mutation.isPending;

  const mutationError =
    createMutation.error?.message ||
    saveStep1Mutation.error?.message ||
    saveStep2Mutation.error?.message ||
    saveStep3Mutation.error?.message ||
    saveStep4Mutation.error?.message ||
    saveStep5Mutation.error?.message ||
    null;

  const resetErrors = () => {
    createMutation.reset();
    saveStep1Mutation.reset();
    saveStep2Mutation.reset();
    saveStep3Mutation.reset();
    saveStep4Mutation.reset();
    saveStep5Mutation.reset();
  };

  // Сервер не принял поля — показать ошибки у них, а не только общим тостом.
  const onError = (error: unknown) => {
    const fields = serverFieldErrors(error);
    if (fields) useStepFeedback.getState().setServerErrors(fields);
  };

  /**
   * Сохраняет текущий шаг и затем вызывает `onDone`. Неизменённый шаг
   * повторно не отправляется. Шаг 1 нового заключения создаёт его; переход
   * на шаг 2 тогда делает сам `createMutation`.
   */
  const saveCurrent = (next: () => void) => {
    const savedStep = currentStep;
    const onDone = () => {
      useStepFeedback.getState().markSaved(savedStep);
      next();
    };
    // Последний ввод мог ещё не попасть в store (debounce 300 мс).
    flushStoreSync();
    // Раздел уходит целиком, отложенный черновик не нужен.
    draftAutosave.cancel();
    const { step1, step2, step3, step4, step5 } = useFormStore.getState();

    const saveIfChanged = <K extends 'step2' | 'step3' | 'step4' | 'step5', T>(
      key: K,
      data: T | null,
      mutate: (data: T, options: { onSuccess: () => void; onError: typeof onError }) => void,
    ) => {
      if (!data || deepEqual(data, lastSavedRef.current[key])) {
        onDone();
        return;
      }
      mutate(data, {
        onSuccess: () => {
          (lastSavedRef.current as Record<string, unknown>)[key] = data;
          onDone();
        },
        onError,
      });
    };

    switch (currentStep) {
      case 1:
        if (!step1) return onDone();
        // Заключение уже создано: сохраняем шаг 1, а не создаём копию.
        if (reportId) saveStep1Mutation.mutate(step1, { onSuccess: onDone, onError });
        else createMutation.mutate(step1, { onError });
        return;
      case 2:
        return saveIfChanged('step2', step2, saveStep2Mutation.mutate);
      case 3:
        return saveIfChanged('step3', step3, saveStep3Mutation.mutate);
      case 4:
        return saveIfChanged('step4', step4, saveStep4Mutation.mutate);
      case 5:
        return saveIfChanged('step5', step5, saveStep5Mutation.mutate);
    }
  };

  const handleSaveAndNext = () => {
    if (!isValid) return;
    saveCurrent(handleNext);
  };

  /**
   * Переход в любой раздел из оглавления. Заполненный шаг сохраняется. Из
   * шагов 2–5 с ошибками уйти можно: изменённое уходит черновиком; если
   * что-то придержано (недописанная строка), раздел помечен «не сохранено».
   * Шаг 1 без номера и дат не сохранить вовсе, поэтому с ним уйти нельзя.
   */
  const handleGoToStep = (target: number) => {
    if (target === currentStep || isSaving) return;
    const feedback = useStepFeedback.getState();
    if (!reportId || (currentStep === 1 && !isValid)) {
      feedback.requestShowErrors();
      return;
    }
    if (isValid) {
      saveCurrent(() => goToStep(target));
      return;
    }
    flushStoreSync();
    if (feedback.currentDirty) {
      // Пометка снимется, когда черновик сохранится без придержанных строк.
      feedback.markUnsaved(currentStep);
      void draftAutosave.flush(currentStep);
    }
    goToStep(target);
  };

  return {
    handleSaveAndNext,
    handleGoToStep,
    mutationError,
    resetErrors,
    isSaving,
  };
}
