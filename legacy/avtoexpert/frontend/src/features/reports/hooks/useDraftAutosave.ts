import { useEffect, useRef } from 'react';
import { draftAutosave } from '../model/draftAutosave';
import { useRefreshLists } from '../model/reportQueries';
import { useStepFeedback } from '../model/stepFeedback';
import { type FormState, useFormStore } from '../model/useFormStore';

const STEP_KEYS: Record<number, keyof FormState> = {
  1: 'step1',
  2: 'step2',
  3: 'step3',
  4: 'step4',
};

/**
 * Подключает фоновое сохранение черновика к открытому заключению: изменения
 * раздела, который эксперт правил, уходят на сервер через паузу после ввода.
 * Формы при открытии записывают в store свои значения по умолчанию — это не
 * правка, поэтому сохраняем только после изменения полей (`currentDirty`).
 */
export function useDraftAutosave(reportId: string | undefined, currentStep: number) {
  const refreshLists = useRefreshLists();
  const refreshRef = useRef(refreshLists);
  refreshRef.current = refreshLists;

  useEffect(() => {
    draftAutosave.configure(reportId, () => refreshRef.current());
  }, [reportId]);

  useEffect(() => {
    const key = STEP_KEYS[currentStep];
    if (!key) return;
    return useFormStore.subscribe((state, prev) => {
      if (state[key] !== prev[key] && useStepFeedback.getState().currentDirty) {
        draftAutosave.schedule(currentStep);
      }
    });
  }, [currentStep]);

  // Ушли со страницы — отправить отложенное; закрывают вкладку до отправки —
  // браузер переспросит.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (draftAutosave.hasPending) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      void draftAutosave.flush();
    };
  }, []);
}
