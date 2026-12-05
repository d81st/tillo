import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EMPTY_DETAILS, repriceDetails, totalsOf, type CaseDetails, type Missing } from '@expertise-valuation';
import { errorMessage } from '../../../shared/api';
import * as expertiseApi from '../expertise.api';
import type { ConclusionState, ExpertiseCase, ExpertiseDetail } from '../expertise.types';

export interface Basics {
  carModel: string;
  carYear: number | null;
  plate: string;
  vin: string;
  mileage: number | null;
  ownerName: string;
}
export type SaveState = 'saved' | 'saving' | 'error';

export const basicsOf = (c: ExpertiseCase): Basics => ({ carModel: c.carModel, carYear: c.carYear, plate: c.plate, vin: c.vin, mileage: c.mileage, ownerName: c.ownerName });

/**
 * Черновик заключения на экране: правки сразу видны (и итоги пересчитываются тем же кодом, что на сервере), а на сервер уходят
 * сами через секунду после последней правки — только то, что менялось. Закрыли страницу — несохранённое уходит сразу.
 * Сервер отказал (неверное значение) — правка остаётся на экране, показывается причина; следующая правка пробует снова.
 */
export function useCaseDraft(initial: ExpertiseDetail) {
  const id = initial.case.id;
  const [details, setDetails] = useState<CaseDetails>({ ...EMPTY_DETAILS, ...initial.details });
  const [basics, setBasics] = useState<Basics>(basicsOf(initial.case));
  const [state, setState] = useState<SaveState>('saved');
  const [error, setError] = useState('');
  /** Что не заполнено — ответ сервера (он знает и про фото); обновляется после каждого сохранения */
  const [missing, setMissing] = useState<Missing[]>(initial.missing);
  const [conclusion, setConclusion] = useState<ConclusionState>(initial.conclusion);
  const dirtyD = useRef(new Set<keyof CaseDetails>());
  const dirtyB = useRef(new Set<keyof Basics>());
  const latest = useRef({ details, basics });
  latest.current = { details, basics };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    if (!dirtyD.current.size && !dirtyB.current.size) return chain.current;
    const dk = [...dirtyD.current];
    const bk = [...dirtyB.current];
    const patch = {
      details: Object.fromEntries(dk.map((k) => [k, latest.current.details[k]])),
      basics: Object.fromEntries(bk.map((k) => [k, latest.current.basics[k]])),
    };
    dirtyD.current.clear();
    dirtyB.current.clear();
    setState('saving');
    chain.current = chain.current.then(async () => {
      try {
        const saved = await expertiseApi.saveDetails(id, patch);
        if (!dirtyD.current.size && !dirtyB.current.size) {
          setMissing(saved.missing);
          setConclusion(saved.conclusion);
        }
        setError('');
        setState(dirtyD.current.size || dirtyB.current.size ? 'saving' : 'saved');
      } catch (e) {
        dk.forEach((k) => dirtyD.current.add(k));
        bk.forEach((k) => dirtyB.current.add(k));
        setError(errorMessage(e));
        setState('error');
      }
    });
    return chain.current;
  }, [id]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 900);
  }, [flush]);

  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  const setD = useCallback(
    <K extends keyof CaseDetails>(key: K, value: CaseDetails[K]) => {
      dirtyD.current.add(key);
      setDetails((d) => ({ ...d, [key]: value }));
      schedule();
    },
    [schedule],
  );
  const setB = useCallback(
    <K extends keyof Basics>(key: K, value: Basics[K]) => {
      dirtyB.current.add(key);
      setBasics((b) => ({ ...b, [key]: value }));
      schedule();
    },
    [schedule],
  );

  /** С пересчитанными суммами работ (часы × нормо-час) — то, что показывается и считается */
  const view = useMemo(() => repriceDetails(details), [details]);
  const totals = useMemo(() => totalsOf({ carYear: basics.carYear, mileage: basics.mileage, receivedOn: initial.case.receivedOn }, details), [basics.carYear, basics.mileage, details, initial.case.receivedOn]);

  /** Перечитать список «что не заполнено» (например, после загрузки фото) */
  const refreshMissing = useCallback(async () => {
    try {
      const d = await expertiseApi.detail(id);
      setMissing(d.missing);
      setConclusion(d.conclusion);
    } catch {
      /* список подскажет при следующем сохранении */
    }
  }, [id]);

  return { details, view, basics, totals, missing, conclusion, refreshMissing, setD, setB, state, error, flush };
}

export type Draft = ReturnType<typeof useCaseDraft>;
