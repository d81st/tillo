import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { photoService } from '../api/photoApi';
import { type ReportsQueryParams, reportService } from '../api/reportApi';
import type { Step2Data, Step3Data, Step4Data, Step5Data } from '../types';
import { summaryQueryKey } from './summaryCache';

export const reportQueryKeys = {
  all: ['reports'] as const,
  lists: () => [...reportQueryKeys.all, 'list'] as const,
  list: (params: ReportsQueryParams) => [...reportQueryKeys.lists(), params] as const,
  detail: (id: string) => [...reportQueryKeys.all, 'detail', id] as const,
  summary: summaryQueryKey,
  photos: (reportId: string) => [...reportQueryKeys.all, 'photos', reportId] as const,
  events: (reportId: string) => [...reportQueryKeys.all, 'events', reportId] as const,
};

export function useReportEventsQuery(reportId: string) {
  return useQuery({
    queryKey: reportQueryKeys.events(reportId),
    queryFn: () => reportService.getEvents(reportId),
    enabled: Boolean(reportId),
    staleTime: 0,
  });
}

export function useReportsQuery(params: ReportsQueryParams) {
  return useQuery({
    queryKey: reportQueryKeys.list(params),
    // Помечаем запрос как `silent`, чтобы axios-интерсептор не показывал
    // глобальный error-toast: ошибки этого запроса обрабатываются локально
    // на Dashboard (transient toast при наличии кэша; persistent inline-блок
    // при пустом списке).
    queryFn: () => reportService.getReports(params, { silent: true }),
    // Сохраняем предыдущие данные при смене queryKey (например, при изменении
    // search/page/limit), чтобы Search_Input на Dashboard не размонтировался
    // во время повторного запроса и пользователь не терял фокус/каретку.
    placeholderData: keepPreviousData,
  });
}

export function useReportDetailQuery(id: string | undefined) {
  return useQuery({
    queryKey: reportQueryKeys.detail(id ?? ''),
    queryFn: () => reportService.getReport(id ?? ''),
    enabled: !!id,
    // Без кэша: при каждом открытии мастер берёт свежие данные. Иначе повторное
    // открытие в течение минуты показало бы версию до последних правок.
    gcTime: 0,
    staleTime: 0,
  });
}

/** Сводка заключения: незаполненные поля и итоги с сервера. */
export function useReportSummaryQuery(id: string | undefined) {
  return useQuery({
    queryKey: reportQueryKeys.summary(id ?? ''),
    queryFn: () => reportService.getSummary(id ?? ''),
    enabled: !!id,
  });
}

/**
 * После сохранения: сводку (что осталось, итоги) сервер вернул в ответе, она
 * уже в кэше (`applySummary`); списки на главной перечитаются при открытии.
 * Данные форм не перечитываются — это перезаписало бы набранное.
 */
export function useRefreshLists() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: reportQueryKeys.lists() });
  };
}

export function useCreateReportMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: reportService.createReport,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reportQueryKeys.lists() });
    },
  });
}

export function useUpdateStep2Mutation(reportId: string) {
  const refreshLists = useRefreshLists();
  return useMutation({
    mutationFn: (data: Step2Data) => reportService.updateStep2(reportId, data),
    onSuccess: refreshLists,
  });
}

export function useUpdateStep3Mutation(reportId: string) {
  const refreshLists = useRefreshLists();
  return useMutation({
    mutationFn: (data: Step3Data) => reportService.updateStep3(reportId, data),
    onSuccess: refreshLists,
  });
}

export function useUpdateStep4Mutation(reportId: string) {
  const refreshLists = useRefreshLists();
  return useMutation({
    mutationFn: (data: Step4Data) => reportService.updateStep4(reportId, data),
    onSuccess: refreshLists,
  });
}

export function useUpdateStep5Mutation(reportId: string) {
  const refreshLists = useRefreshLists();
  return useMutation({
    mutationFn: (data: Step5Data) => reportService.updateStep5(reportId, data),
    onSuccess: refreshLists,
  });
}

export function useDeleteReportMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (arg: string | { id: string; reason?: string }) =>
      typeof arg === 'string'
        ? reportService.deleteReport(arg)
        : reportService.deleteReport(arg.id, arg.reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reportQueryKeys.lists() });
    },
  });
}

export function usePhotosQuery(reportId: string | undefined) {
  return useQuery({
    queryKey: reportQueryKeys.photos(reportId!),
    queryFn: () => photoService.getPhotos(reportId!),
    enabled: !!reportId,
  });
}

export function useUploadPhotosMutation(reportId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (files: File[]) => photoService.uploadPhotos(reportId, files),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: reportQueryKeys.photos(reportId),
      });
    },
  });
}

export function useDeletePhotoMutation(reportId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (photoId: string) => photoService.deletePhoto(reportId, photoId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: reportQueryKeys.photos(reportId),
      });
    },
  });
}
