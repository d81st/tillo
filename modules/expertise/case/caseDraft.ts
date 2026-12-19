import { createMemo, createSignal, onCleanup } from 'solid-js';
import { EMPTY_DETAILS, repriceDetails, totalsOf, type CaseDetails, type Missing } from '../valuation/index';
import { ApiError, errorMessage } from '@/shared/api';
import { onLive } from '@/solid/shared/live';
import { FIELD_LABELS } from './constants';
import { badBasic, badDetail, basicsOf, same, type Basics, type EditConflict, type SaveState } from './draft.rules';
import type { ConclusionState, ExpertiseCase, ExpertiseDetail } from '../expertise.types';
import { rpc } from '@/shared/rpc';

/**
 * Черновик заключения на экране: правки сразу видны, итоги пересчитываются
 * тем же кодом, что на сервере, а на сервер уходят сами через 0,9 с после последней правки — только то, что менялось.
 * Сервер отказал в одном поле — оно ждёт исправления, остальные сохраняются. Ту же правку уже сделал другой — конфликт
 * с выбором «взять чужое / оставить моё».
 *
 * Живые данные (тема expertise): правку другого человека в этом деле форма подхватывает сама — сразу, а не после
 * собственного сохранения. Свои несохранённые поля при этом не трогаются: перечитывание идёт в той же очереди, что
 * и сохранения, поэтому ответ сервера не может «обогнать» отправленную правку. Шапка дела (статус, эксперт, номер)
 * и «можно ли править» тоже живые: офис закрыл дело — форма у эксперта становится только для просмотра.
 * Ушли со страницы или свернули вкладку — несохранённое уходит сразу.
 */
export function createCaseDraft(initial: ExpertiseDetail) {
  const id = initial.case.id;
  const [details, setDetails] = createSignal<CaseDetails>({ ...EMPTY_DETAILS, ...initial.details });
  const [basics, setBasics] = createSignal<Basics>(basicsOf(initial.case));
  const [info, setInfo] = createSignal<ExpertiseCase>(initial.case);
  const [canEdit, setCanEdit] = createSignal(initial.canEdit);
  const [state, setState] = createSignal<SaveState>('saved');
  const [error, setError] = createSignal('');
  /** Что не заполнено — ответ сервера (он знает и про фото); обновляется после каждого сохранения */
  const [missing, setMissing] = createSignal<Missing[]>(initial.missing);
  const [conclusion, setConclusion] = createSignal<ConclusionState>(initial.conclusion);
  const [conflict, setConflict] = createSignal<EditConflict | null>(null);
  /** Какими поля были на сервере в последний раз, когда мы их видели: по ним сервер узнаёт, что чужую правку затирать нельзя */
  const baseD: Record<string, unknown> = { ...initial.details };
  const baseB: Record<string, unknown> = { ...basicsOf(initial.case) };
  /** Поля, которые сервер отверг (значение неверно): не отправляются, пока человек не изменит значение */
  const rejected = new Map<string, string>();
  const dirtyD = new Set<keyof CaseDetails>();
  const dirtyB = new Set<keyof Basics>();
  const dirty = () => dirtyD.size + dirtyB.size > 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;

  /** Состояние с сервера: запоминаем как «видели», поля, которые сейчас не правят, подхватываем */
  const adopt = (srv: ExpertiseDetail, dk: Array<keyof CaseDetails>, bk: Array<keyof Basics>) => {
    const sb = basicsOf(srv.case);
    const takeD = (Object.keys(srv.details) as Array<keyof CaseDetails>).filter((k) => !dirtyD.has(k) || dk.includes(k));
    const takeB = (Object.keys(sb) as Array<keyof Basics>).filter((k) => !dirtyB.has(k) || bk.includes(k));
    for (const k of takeD) baseD[k] = srv.details[k];
    for (const k of takeB) baseB[k] = sb[k];
    const nextD = { ...details() } as Record<string, unknown>;
    let changedD = false;
    for (const k of takeD)
      if (!dk.includes(k) && !dirtyD.has(k) && !same(nextD[k], srv.details[k])) {
        nextD[k] = srv.details[k];
        changedD = true;
      }
    if (changedD) setDetails(nextD as unknown as CaseDetails);
    const nextB = { ...basics() } as Record<string, unknown>;
    let changedB = false;
    for (const k of takeB)
      if (!bk.includes(k) && !dirtyB.has(k) && !same(nextB[k], sb[k])) {
        nextB[k] = sb[k];
        changedB = true;
      }
    if (changedB) setBasics(nextB as unknown as Basics);
    setInfo(srv.case);
    setCanEdit(srv.canEdit);
  };

  const flush = (): Promise<void> => {
    clearTimeout(timer);
    // Пока конфликт не решён, ничего не отправляем: иначе тот же отказ повторялся бы после каждой правки
    if (conflict() || !dirty()) return chain;
    const d = details();
    const b = basics();
    const allD = [...dirtyD];
    const allB = [...dirtyB];
    const holdD = allD.filter((k) => badDetail(k, d[k]) || rejected.has(k));
    const holdB = allB.filter((k) => badBasic(k, b[k]) || rejected.has(k));
    const dk = allD.filter((k) => !holdD.includes(k));
    const bk = allB.filter((k) => !holdB.includes(k));
    const held = () => [...holdD, ...holdB].map((k) => `${FIELD_LABELS[k] ?? k}${rejected.has(k) ? ` (${rejected.get(k)})` : ''}`);
    if (!dk.length && !bk.length) {
      setError(`не сохранены поля: ${held().join('; ')}`);
      setState('error');
      return chain;
    }
    const patch = {
      details: Object.fromEntries(dk.map((k) => [k, d[k]])),
      basics: Object.fromEntries(bk.map((k) => [k, b[k]])),
      base: {
        details: Object.fromEntries(dk.map((k) => [k, baseD[k]])),
        basics: Object.fromEntries(bk.map((k) => [k, baseB[k]])),
      },
    };
    dirtyD.clear();
    dirtyB.clear();
    holdD.forEach((k) => dirtyD.add(k));
    holdB.forEach((k) => dirtyB.add(k));
    setState('saving');
    chain = chain.then(async () => {
      try {
        const saved = await rpc.expertise.cases.saveDetails({ id, ...patch });
        adopt(saved, dk, bk);
        if (!dirty()) {
          setMissing(saved.missing);
          setConclusion(saved.conclusion);
        }
        const holding = holdD.length + holdB.length > 0;
        setError(holding ? `не сохранены поля: ${held().join('; ')}` : '');
        setState(holding ? 'error' : dirty() ? 'saving' : 'saved');
      } catch (e) {
        dk.forEach((k) => dirtyD.add(k));
        bk.forEach((k) => dirtyB.add(k));
        if (e instanceof ApiError && e.code === 'EDIT_CONFLICT') {
          setConflict({ keys: (e.field ?? '').split(',').filter(Boolean), message: e.message });
          setError('');
        } else if (e instanceof ApiError && e.code === 'VALIDATION' && e.field && ([...dk, ...bk] as string[]).includes(e.field)) {
          // Сервер отверг одно поле (например, год на середине набора): откладываем его и сразу сохраняем остальные
          rejected.set(e.field, e.message);
          setTimeout(() => void flush(), 0);
          return;
        } else setError(errorMessage(e));
        setState('error');
      }
    });
    return chain;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), 900);
  };

  const setD = <K extends keyof CaseDetails>(key: K, value: CaseDetails[K]) => {
    dirtyD.add(key);
    rejected.delete(key);
    setDetails((d) => ({ ...d, [key]: value }));
    schedule();
  };
  const setB = <K extends keyof Basics>(key: K, value: Basics[K]) => {
    dirtyB.add(key);
    rejected.delete(key);
    setBasics((b) => ({ ...b, [key]: value }));
    schedule();
  };

  /** С пересчитанными суммами работ (часы × нормо-час) — то, что показывается и считается */
  const view = createMemo(() => repriceDetails(details()));
  const totals = createMemo(() => totalsOf({ carYear: basics().carYear, mileage: basics().mileage, receivedOn: info().receivedOn }, details()));

  /** Перечитать список «что не заполнено» (например, после загрузки фото) */
  const refreshMissing = async () => {
    try {
      const d = await rpc.expertise.cases.get({ id });
      setMissing(d.missing);
      setConclusion(d.conclusion);
    } catch {
      /* список подскажет при следующем сохранении */
    }
  };

  /** «Взять чужое»: свои правки этих полей отбрасываются, на экране — версия с сервера */
  const takeTheirs = async () => {
    const c = conflict();
    if (!c) return;
    const srv = await rpc.expertise.cases.get({ id });
    const sb = basicsOf(srv.case);
    for (const k of c.keys) {
      dirtyD.delete(k as keyof CaseDetails);
      dirtyB.delete(k as keyof Basics);
    }
    setDetails((d) => ({ ...d, ...Object.fromEntries(c.keys.filter((k) => k in srv.details).map((k) => [k, srv.details[k as keyof CaseDetails]])) }));
    setBasics((b) => ({ ...b, ...Object.fromEntries(c.keys.filter((k) => k in sb).map((k) => [k, sb[k as keyof Basics]])) }));
    adopt(srv, [], []);
    setMissing(srv.missing);
    setConclusion(srv.conclusion);
    setConflict(null);
    setState(dirty() ? 'saving' : 'saved');
    void flush();
  };

  /** «Оставить моё»: считаем, что видели чужую версию, и сохраняем свою поверх неё */
  const keepMine = async () => {
    const c = conflict();
    if (!c) return;
    const srv = await rpc.expertise.cases.get({ id });
    const sb = basicsOf(srv.case);
    for (const k of c.keys) {
      if (k in srv.details) baseD[k] = srv.details[k as keyof CaseDetails];
      if (k in sb) baseB[k] = sb[k as keyof Basics];
    }
    setConflict(null);
    setState('saving');
    void flush();
  };

  // Живые данные: перечитать дело в очереди сохранений (несколько событий подряд — одно перечитывание)
  let pulling = false;
  const pull = () => {
    if (pulling || disposed) return;
    pulling = true;
    chain = chain.then(async () => {
      pulling = false;
      if (disposed) return;
      try {
        const srv = await rpc.expertise.cases.get({ id });
        adopt(srv, [], []);
        if (!dirty()) {
          setMissing(srv.missing);
          setConclusion(srv.conclusion);
        }
      } catch {
        /* следующее событие или сохранение подтянет */
      }
    });
  };
  let missed = false;
  onCleanup(
    onLive(['expertise', 'files'], () => {
      if (document.visibilityState === 'hidden') missed = true;
      else pull();
    }),
  );
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') void flush();
    else if (missed) {
      missed = false;
      pull();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  onCleanup(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    void flush();
    disposed = true;
  });

  return {
    caseId: id,
    info,
    /** Только просмотр: дело закрыто или его ведёт другой эксперт */
    ro: () => !canEdit(),
    conflict,
    takeTheirs,
    keepMine,
    details,
    view,
    basics,
    totals,
    missing,
    conclusion,
    refreshMissing,
    setD,
    setB,
    state,
    error,
    flush,
  };
}

export type Draft = ReturnType<typeof createCaseDraft>;
