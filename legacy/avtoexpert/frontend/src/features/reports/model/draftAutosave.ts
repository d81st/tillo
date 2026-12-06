import { isAxiosError } from 'axios';
import { create } from 'zustand';
import { step1Schema } from '@/features/reports/schema/step1.schema';
import { step2Schema } from '@/features/reports/schema/step2.schema';
import { step3Schema } from '@/features/reports/schema/step3.schema';
import { step4Schema } from '@/features/reports/schema/step4.schema';
import { reportService } from '../api/reportApi';
import { draftStep4, invalidFields, withoutFields } from '../lib/draftPayload';
import { toApiAutosave } from '../lib/reportMapper';
import { useStepFeedback } from './stepFeedback';
import { useFormStore } from './useFormStore';

/**
 * Фоновое сохранение черновика: через {@link DRAFT_DELAY_MS} после ввода
 * текущий раздел уходит на сервер, даже если в нём ещё есть ошибки. Шаг 1
 * сохраняется, только когда номер и даты верны (без них заключение не
 * сохранить); на шаге 4 недописанные строки придерживаются (`draftStep4`).
 */
export const DRAFT_DELAY_MS = 1500;

export type DraftStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export const useDraftStatus = create<{
  status: DraftStatus;
  savedAt: Date | null;
  /** Сколько полей и строк не сохранено из-за ошибок в последнем черновике. */
  held: number;
}>(() => ({
  status: 'idle',
  savedAt: null,
  held: 0,
}));

const setStatus = (status: DraftStatus) =>
  useDraftStatus.setState(status === 'saved' ? { status, savedAt: new Date() } : { status });

/** Поля из ответа 400 (`details.fieldErrors`), которые сервер не принял. */
function rejectedFields(error: unknown): string[] {
  if (!isAxiosError(error) || error.response?.status !== 400) return [];
  const fieldErrors = (error.response.data as { details?: { fieldErrors?: object } })?.details
    ?.fieldErrors;
  return fieldErrors ? Object.keys(fieldErrors) : [];
}

class DraftAutosave {
  private reportId: string | undefined;
  private onSaved: () => void = () => {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingStep: number | null = null;
  private chain: Promise<void> = Promise.resolve();
  /** Последний отправленный снимок раздела: повторно то же не шлём. */
  private lastSent = new Map<number, string>();
  /** Сколько строк раздела придержано при последней отправке. */
  private lastHeld = new Map<number, number>();

  configure(reportId: string | undefined, onSaved: () => void) {
    if (reportId !== this.reportId) {
      this.lastSent.clear();
      this.lastHeld.clear();
      useDraftStatus.setState({ status: 'idle', savedAt: null, held: 0 });
    }
    this.reportId = reportId;
    this.onSaved = onSaved;
  }

  /** Раздел изменился: сохранить через паузу после ввода. */
  schedule(step: number) {
    if (!this.reportId || step === 5) return;
    if (this.pendingStep !== null && this.pendingStep !== step) void this.flush();
    this.pendingStep = step;
    if (this.timer) clearTimeout(this.timer);
    setStatus('pending');
    this.timer = setTimeout(() => void this.flush(), DRAFT_DELAY_MS);
  }

  /**
   * Отправить отложенное сейчас; с `step` — проверить и этот раздел, даже если
   * ничего не отложено (уход из раздела). Ждёт окончания отправки.
   */
  flush(step?: number): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const steps = new Set<number>();
    if (this.pendingStep !== null) steps.add(this.pendingStep);
    if (step !== undefined && step !== 5) steps.add(step);
    this.pendingStep = null;
    for (const s of steps) this.chain = this.chain.then(() => this.send(s));
    return this.chain;
  }

  /** Раздел сохраняется целиком кнопкой — отложенный черновик не нужен. */
  cancel() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pendingStep = null;
    if (useDraftStatus.getState().status === 'pending') setStatus('idle');
  }

  get hasPending() {
    const { status } = useDraftStatus.getState();
    return status === 'pending' || status === 'saving';
  }

  private async send(step: number) {
    const reportId = this.reportId;
    if (!reportId) return;
    const state = useFormStore.getState();
    let held = 0;
    let payload: Record<string, unknown> | null = null;
    let snapshot = '';

    if (step === 1) {
      const step1 = state.step1;
      if (!step1 || !step1Schema.safeParse(step1).success) {
        setStatus('idle');
        return;
      }
      snapshot = JSON.stringify(step1);
      if (snapshot === this.lastSent.get(step)) return this.done(step, 0, false);
      setStatus('saving');
      try {
        await reportService.updateStep1(reportId, step1, { background: true });
      } catch {
        return setStatus('error');
      }
    } else {
      // Неверные значения не сохраняются: остаются в поле, пока их не исправят.
      if (step === 2 && state.step2) {
        const invalid = invalidFields(step2Schema, state.step2);
        held = invalid.length;
        payload = withoutFields(toApiAutosave({ step2: state.step2 }), invalid);
      }
      if (step === 3 && state.step3) {
        const invalid = invalidFields(step3Schema, state.step3);
        held = invalid.length;
        payload = withoutFields(toApiAutosave({ step3: state.step3 }), invalid);
      }
      if (step === 4 && state.step4) {
        const draft = draftStep4(state.step4);
        const invalid = invalidFields(step4Schema, draft.data);
        held = draft.held + invalid.length;
        payload = withoutFields(toApiAutosave({ step4: draft.data }), invalid);
      }
      if (!payload) return;
      snapshot = JSON.stringify(payload);
      if (snapshot === this.lastSent.get(step)) {
        return this.done(step, this.lastHeld.get(step) ?? 0, false);
      }
      setStatus('saving');
      try {
        await reportService.autosaveFields(reportId, payload);
      } catch (error) {
        // Поле с неверным значением (например, слишком длинное) не должно
        // мешать сохранить остальные: повторяем без него один раз.
        const rejected = rejectedFields(error);
        if (rejected.length === 0) return setStatus('error');
        const rest = Object.fromEntries(
          Object.entries(payload).filter(([key]) => !rejected.includes(key)),
        );
        held += rejected.length;
        try {
          if (Object.keys(rest).length > 0) await reportService.autosaveFields(reportId, rest);
        } catch {
          return setStatus('error');
        }
      }
    }

    this.lastSent.set(step, snapshot);
    this.lastHeld.set(step, held);
    this.done(step, held, true);
  }

  private done(step: number, held: number, sent: boolean) {
    useDraftStatus.setState({ held });
    if (held === 0) useStepFeedback.getState().markSaved(step);
    else useStepFeedback.getState().markUnsaved(step);
    if (sent || useDraftStatus.getState().status !== 'idle') setStatus('saved');
    if (sent) this.onSaved();
  }
}

export const draftAutosave = new DraftAutosave();
