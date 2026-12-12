import { onCleanup, onMount } from 'solid-js';
import { useShell } from '../shell';

/** Страница сообщает, как себя обновить (жест «потянуть вниз»): раздел и сводка — вместе, как usePageRefresh у React */
export function usePageRefresh(fn: () => Promise<unknown> | void): void {
  const shell = useShell();
  onMount(() => shell.setPageRefresh(fn));
  onCleanup(() => shell.setPageRefresh(null));
}

/** Обновить сводку бизнеса (шапка, значки меню) после своего действия */
export function useSummaryRefresh(): () => Promise<void> {
  return useShell().refreshSummary;
}
