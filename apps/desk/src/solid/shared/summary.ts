import { onCleanup, onMount, type Accessor } from 'solid-js';
import type { Summary } from '../../shared/types';
import { useShell } from '../shell';

/** Страница сообщает, как себя обновить (жест «потянуть вниз»): раздел и сводка — вместе */
export function usePageRefresh(fn: () => Promise<unknown> | void): void {
  const shell = useShell();
  onMount(() => shell.setPageRefresh(fn));
  onCleanup(() => shell.setPageRefresh(null));
}

/** Обновить сводку бизнеса (шапка, значки меню) после своего действия */
export function useSummaryRefresh(): () => Promise<void> {
  return useShell().refreshSummary;
}

/** Сводка бизнеса — живая: обновилась в оболочке — обновится и здесь */
export function useSummary(): Accessor<Summary | null> {
  return useShell().summary;
}
