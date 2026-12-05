import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EMPTY_DETAILS, repriceDetails, totalsOf, type CaseDetails, type Missing } from '@expertise-valuation';
import { ApiError, errorMessage } from '../../../shared/api';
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

/** Правка не сохранена, потому что те же поля уже изменил кто-то другой */
export interface EditConflict {
  keys: string[];
  message: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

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
  const [conflict, setConflict] = useState<EditConflict | null>(null);
  const conflictRef = useRef<EditConflict | null>(null);
  conflictRef.current = conflict;
  /** Какими поля были на сервере в последний раз, когда мы их видели: по ним сервер узнаёт, что чужую правку затирать нельзя */
  const baseD = useRef<Record<string, unknown>>({ ...initial.details });
  const baseB = useRef<Record<string, unknown>>({ ...basicsOf(initial.case) });
  const dirtyD = useRef(new Set<keyof CaseDetails>());
  const dirtyB = useRef(new Set<keyof Basics>());
  const latest = useRef({ details, basics });
  latest.current = { details, basics };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());

  /**
   * Состояние с сервера после сохранения: запоминаем его как «видели», а поля, которые мы сейчас не правим, подхватываем —
   * так чужие правки появляются у всех после очередного сохранения. Свои несохранённые поля не трогаем.
   */
  const adopt = useCallback((srv: ExpertiseDetail, dk: Array<keyof CaseDetails>, bk: Array<keyof Basics>) => {
    const sb = basicsOf(srv.case);
    const takeD = (Object.keys(srv.details) as Array<keyof CaseDetails>).filter((k) => !dirtyD.current.has(k) || dk.includes(k));
    const takeB = (Object.keys(sb) as Array<keyof Basics>).filter((k) => !dirtyB.current.has(k) || bk.includes(k));
    for (const k of takeD) baseD.current[k] = srv.details[k];
    for (const k of takeB) baseB.current[k] = sb[k];
    setDetails((d) => {
      const next = { ...d };
      for (const k of takeD) if (!dk.includes(k) && !dirtyD.current.has(k) && !same(next[k], srv.details[k])) (next as Record<string, unknown>)[k] = srv.details[k];
      return next;
    });
    setBasics((b) => {
      const next = { ...b };
      for (const k of takeB) if (!bk.includes(k) && !dirtyB.current.has(k) && !same(next[k], sb[k])) (next as Record<string, unknown>)[k] = sb[k];
      return next;
    });
  }, []);

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    // Пока конфликт не решён, ничего не отправляем: иначе тот же отказ повторялся бы после каждой правки
    if (conflictRef.current || (!dirtyD.current.size && !dirtyB.current.size)) return chain.current;
    const dk = [...dirtyD.current];
    const bk = [...dirtyB.current];
    const patch = {
      details: Object.fromEntries(dk.map((k) => [k, latest.current.details[k]])),
      basics: Object.fromEntries(bk.map((k) => [k, latest.current.basics[k]])),
      base: {
        details: Object.fromEntries(dk.map((k) => [k, baseD.current[k]])),
        basics: Object.fromEntries(bk.map((k) => [k, baseB.current[k]])),
      },
    };
    dirtyD.current.clear();
    dirtyB.current.clear();
    setState('saving');
    chain.current = chain.current.then(async () => {
      try {
        const saved = await expertiseApi.saveDetails(id, patch);
        adopt(saved, dk, bk);
        if (!dirtyD.current.size && !dirtyB.current.size) {
          setMissing(saved.missing);
          setConclusion(saved.conclusion);
        }
        setError('');
        setState(dirtyD.current.size || dirtyB.current.size ? 'saving' : 'saved');
      } catch (e) {
        dk.forEach((k) => dirtyD.current.add(k));
        bk.forEach((k) => dirtyB.current.add(k));
        if (e instanceof ApiError && e.code === 'EDIT_CONFLICT') {
          setConflict({ keys: (e.field ?? '').split(',').filter(Boolean), message: e.message });
          setError('');
        } else setError(errorMessage(e));
        setState('error');
      }
    });
    return chain.current;
  }, [id, adopt]);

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

  /** «Взять чужое»: свои правки этих полей отбрасываются, на экране — версия с сервера */
  const takeTheirs = useCallback(async () => {
    const c = conflictRef.current;
    if (!c) return;
    const srv = await expertiseApi.detail(id);
    const sb = basicsOf(srv.case);
    for (const k of c.keys) {
      dirtyD.current.delete(k as keyof CaseDetails);
      dirtyB.current.delete(k as keyof Basics);
    }
    setDetails((d) => ({ ...d, ...Object.fromEntries(c.keys.filter((k) => k in srv.details).map((k) => [k, srv.details[k as keyof CaseDetails]])) }));
    setBasics((b) => ({ ...b, ...Object.fromEntries(c.keys.filter((k) => k in sb).map((k) => [k, sb[k as keyof Basics]])) }));
    adopt(srv, [], []);
    setMissing(srv.missing);
    setConclusion(srv.conclusion);
    conflictRef.current = null;
    setConflict(null);
    setState(dirtyD.current.size || dirtyB.current.size ? 'saving' : 'saved');
    void flush();
  }, [id, adopt, flush]);

  /** «Оставить моё»: считаем, что видели чужую версию, и сохраняем свою поверх неё */
  const keepMine = useCallback(async () => {
    const c = conflictRef.current;
    if (!c) return;
    const srv = await expertiseApi.detail(id);
    const sb = basicsOf(srv.case);
    for (const k of c.keys) {
      if (k in srv.details) baseD.current[k] = srv.details[k as keyof CaseDetails];
      if (k in sb) baseB.current[k] = sb[k as keyof Basics];
    }
    conflictRef.current = null;
    setConflict(null);
    setState('saving');
    void flush();
  }, [id, flush]);

  return { conflict, takeTheirs, keepMine, details, view, basics, totals, missing, conclusion, refreshMissing, setD, setB, state, error, flush };
}

export type Draft = ReturnType<typeof useCaseDraft>;
