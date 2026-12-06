import { queryClient } from '@/app/providers/queryClient';
import type { ReportSummary } from '../types';

/** Ключ кэша сводки заключения (что осталось, итоги). */
export const summaryQueryKey = (id: string) => ['reports', 'summary', id] as const;

/**
 * Сервер возвращает свежую сводку в ответе на каждое сохранение: кладём её в
 * кэш, чтобы не запрашивать `/summary` отдельным запросом.
 */
export function applySummary(id: string, data: unknown): void {
  const summary = (data as { summary?: ReportSummary } | undefined)?.summary;
  if (summary) queryClient.setQueryData(summaryQueryKey(id), summary);
}

/**
 * Документ скачан: отметка «Изменено после скачивания» снимается, поэтому
 * сводка и списки на главной перечитываются.
 */
export function refreshAfterDownload(): void {
  void queryClient.invalidateQueries({ queryKey: ['reports', 'summary'] });
  void queryClient.invalidateQueries({ queryKey: ['reports', 'list'] });
}
