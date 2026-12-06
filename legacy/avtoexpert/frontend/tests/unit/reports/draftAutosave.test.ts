import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const autosaveFields = vi.fn();
const updateStep1 = vi.fn();
vi.mock('@/features/reports/api/reportApi', () => ({
  reportService: {
    autosaveFields: (...args: unknown[]) => autosaveFields(...args),
    updateStep1: (...args: unknown[]) => updateStep1(...args),
  },
}));

import { draftStep4 } from '@/features/reports/lib/draftPayload';
import { draftAutosave, useDraftStatus } from '@/features/reports/model/draftAutosave';
import { useStepFeedback } from '@/features/reports/model/stepFeedback';
import { useFormStore } from '@/features/reports/model/useFormStore';
import type { Step4Data } from '@/features/reports/types';

const step4 = (over: Partial<Step4Data> = {}): Step4Data => ({
  hourly_rate: 130_000,
  repair_works: [],
  paint_works: [],
  spare_parts: [],
  materials: [],
  ...over,
});

describe('draftStep4', () => {
  it('придерживает недописанные строки, пустую новую не считает ошибкой', () => {
    const { data, held } = draftStep4(
      step4({
        repair_works: [
          { part_name: 'Бампер', kind: 'repair', hours: 2.5, qty: 1 },
          { part_name: '', kind: 'repair', hours: 0, qty: 1 },
          { part_name: 'Крыло', kind: 'repair', hours: 0, qty: 1 },
        ],
        spare_parts: [{ name: 'Фара', qty: 1, price: 0 }],
      }),
    );
    expect(data.repair_works).toHaveLength(1);
    expect(data.spare_parts).toHaveLength(0);
    // «Крыло» без часов и «Фара» без цены начаты, пустая строка — нет.
    expect(held).toBe(2);
  });
});

describe('фоновое сохранение черновика', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    autosaveFields.mockResolvedValue(undefined);
    draftAutosave.configure('r-1', () => {});
    useStepFeedback.setState({ unsavedSteps: [4], currentDirty: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    useFormStore.getState().resetForm();
    draftAutosave.configure(undefined, () => {});
  });

  it('отправляет раздел через паузу после ввода, один раз', async () => {
    useFormStore.getState().setStep4(step4());
    draftAutosave.schedule(4);
    draftAutosave.schedule(4);
    expect(useDraftStatus.getState().status).toBe('pending');
    await vi.advanceTimersByTimeAsync(1600);
    expect(autosaveFields).toHaveBeenCalledTimes(1);
    expect(autosaveFields.mock.calls[0]?.[1]).toMatchObject({ hourly_rate: 130_000 });
    expect(useDraftStatus.getState().status).toBe('saved');
    expect(useStepFeedback.getState().unsavedSteps).toEqual([]);
  });

  it('с придержанной строкой раздел остаётся «не сохранено»', async () => {
    useFormStore
      .getState()
      .setStep4(step4({ repair_works: [{ part_name: 'Крыло', kind: 'repair', hours: 0, qty: 1 }] }));
    await draftAutosave.flush(4);
    expect(autosaveFields).toHaveBeenCalledTimes(1);
    expect(useStepFeedback.getState().unsavedSteps).toEqual([4]);
  });

  it('поле, которое сервер не принял, не мешает сохранить остальные', async () => {
    autosaveFields.mockRejectedValueOnce(
      new AxiosError('bad', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { details: { fieldErrors: { hourly_rate: ['Целое число'] } } },
      }),
    );
    useFormStore.getState().setStep4(step4({ hourly_rate: 1.5 }));
    await draftAutosave.flush(4);
    expect(autosaveFields).toHaveBeenCalledTimes(2);
    expect(autosaveFields.mock.calls[1]?.[1]).not.toHaveProperty('hourly_rate');
    expect(useDraftStatus.getState().status).toBe('saved');
  });

  it('шаг 1 с неверными данными не отправляется', async () => {
    useFormStore.getState().setStep1({
      expert_id: 'e',
      report_number: '',
      report_date: '2026-10-05',
      application_date: '2026-10-04',
    });
    await draftAutosave.flush(1);
    expect(updateStep1).not.toHaveBeenCalled();
  });
});
