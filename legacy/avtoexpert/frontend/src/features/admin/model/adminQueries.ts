import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ReportEventAction } from '@/features/reports';
import { adminService } from '../api/adminApi';
import type { AdminCreator, AdminReport, AdminReportsQueryParams } from '../types';

export const adminQueryKeys = {
  all: ['admin'] as const,
  reports: (params: AdminReportsQueryParams) => [...adminQueryKeys.all, 'reports', params] as const,
  creators: () => [...adminQueryKeys.all, 'creators'] as const,
  creator: (id: string) => [...adminQueryKeys.all, 'creators', id] as const,
  template: () => [...adminQueryKeys.all, 'template'] as const,
  events: (params: object) => [...adminQueryKeys.all, 'events', params] as const,
};

export function useAdminReportsQuery(params: AdminReportsQueryParams) {
  return useQuery({
    queryKey: adminQueryKeys.reports(params),
    // Фильтры меняются — прежний список виден, пока грузится новый.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const response = await adminService.getAllReports(params);
      return {
        data: response.data as unknown as AdminReport[],
        pagination: response.pagination,
      };
    },
  });
}

export function useAdminCreatorsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.creators(),
    queryFn: (): Promise<AdminCreator[]> => adminService.getAllCreators(),
  });
}

export function useAdminEventsQuery(params: {
  page: number;
  creatorId?: string;
  action?: ReportEventAction;
}) {
  return useQuery({
    queryKey: adminQueryKeys.events(params),
    queryFn: () => adminService.getEvents(params),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

export function useAdminCreatorCardQuery(id: string) {
  return useQuery({
    queryKey: adminQueryKeys.creator(id),
    queryFn: () => adminService.getCreatorCard(id),
    enabled: Boolean(id),
  });
}

export function useAdminTemplateQuery() {
  return useQuery({
    queryKey: adminQueryKeys.template(),
    queryFn: adminService.getTemplateInfo,
  });
}
