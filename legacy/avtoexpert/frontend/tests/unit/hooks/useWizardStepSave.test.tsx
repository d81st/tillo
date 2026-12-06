import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UseReportWizardReturn } from '@/features/reports/hooks/useReportWizard';
import { useWizardStepSave } from '@/features/reports/hooks/useWizardStepSave';
import { useStepFeedback } from '@/features/reports/model/stepFeedback';
import { useFormStore } from '@/features/reports/model/useFormStore';

const step1 = {
  expert_id: 'e1',
  report_number: '04-1/10/07',
  report_date: '2026-10-04',
  application_date: '2026-10-03',
};

function wizard(reportId: string | undefined, currentStep = 1) {
  const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
  const w = {
    currentStep,
    reportId,
    createMutation: mutation(),
    saveStep1Mutation: mutation(),
    saveStep2Mutation: mutation(),
    saveStep3Mutation: mutation(),
    saveStep4Mutation: mutation(),
    saveStep5Mutation: mutation(),
    handleNext: vi.fn(),
    handlePrevious: vi.fn(),
    goToStep: vi.fn(),
  };
  return w as unknown as UseReportWizardReturn & typeof w;
}

describe('useWizardStepSave — step 1', () => {
  afterEach(() => useFormStore.getState().resetForm());

  it('creates a report only when it does not exist yet', () => {
    useFormStore.getState().setStep1(step1);
    const w = wizard(undefined);
    const { result } = renderHook(() => useWizardStepSave({ wizard: w, isValid: true }));
    act(() => result.current.handleSaveAndNext());
    expect(w.createMutation.mutate).toHaveBeenCalledWith(step1, expect.objectContaining({ onError: expect.any(Function) }));
    expect(w.saveStep1Mutation.mutate).not.toHaveBeenCalled();
  });

  it('saves step 1 of an opened report instead of creating a copy', () => {
    useFormStore.getState().setStep1(step1);
    const w = wizard('r-1');
    const { result } = renderHook(() => useWizardStepSave({ wizard: w, isValid: true }));
    act(() => result.current.handleSaveAndNext());
    expect(w.createMutation.mutate).not.toHaveBeenCalled();
    expect(w.saveStep1Mutation.mutate).toHaveBeenCalledWith(
      step1,
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
    const [, options] = w.saveStep1Mutation.mutate.mock.calls[0] as [unknown, { onSuccess: () => void }];
    options.onSuccess();
    expect(w.handleNext).toHaveBeenCalled();
  });
});

describe('useWizardStepSave — переход по оглавлению', () => {
  afterEach(() => {
    useFormStore.getState().resetForm();
    useStepFeedback.setState({ unsavedSteps: [], currentDirty: false });
  });

  it('заполненный раздел сохраняется, затем открывается выбранный', () => {
    useFormStore.getState().setStep1(step1);
    const w = wizard('r-1');
    const { result } = renderHook(() => useWizardStepSave({ wizard: w, isValid: true }));
    act(() => result.current.handleGoToStep(4));
    const [, options] = w.saveStep1Mutation.mutate.mock.calls[0] as [unknown, { onSuccess: () => void }];
    expect(w.goToStep).not.toHaveBeenCalled();
    options.onSuccess();
    expect(w.goToStep).toHaveBeenCalledWith(4);
  });

  it('новое заключение: дальше шага 1 не уйти', () => {
    const w = wizard(undefined);
    const { result } = renderHook(() => useWizardStepSave({ wizard: w, isValid: true }));
    act(() => result.current.handleGoToStep(3));
    expect(w.goToStep).not.toHaveBeenCalled();
  });

  it('раздел с ошибками без изменений: переход без пометки', () => {
    const w = wizard('r-1', 2);
    const { result } = renderHook(() => useWizardStepSave({ wizard: w, isValid: false }));
    act(() => result.current.handleGoToStep(4));
    expect(w.goToStep).toHaveBeenCalledWith(4);
    expect(useStepFeedback.getState().unsavedSteps).toEqual([]);
    expect(w.saveStep2Mutation.mutate).not.toHaveBeenCalled();
  });

  it('изменённый раздел с ошибками помечается «не сохранено»', () => {
    useStepFeedback.setState({ currentDirty: true });
    const w = wizard('r-1', 4);
    const { result } = renderHook(() => useWizardStepSave({ wizard: w, isValid: false }));
    act(() => result.current.handleGoToStep(1));
    expect(w.goToStep).toHaveBeenCalledWith(1);
    expect(useStepFeedback.getState().unsavedSteps).toEqual([4]);
  });
});
