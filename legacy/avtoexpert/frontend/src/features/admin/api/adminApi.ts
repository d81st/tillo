import type { ReportEvent, ReportEventAction } from '@/features/reports';
import apiClient from '@/shared/api/client';
import type { PaginatedResponse } from '@/shared/api/types';
import type {
  AdminCreator,
  AdminReportsQueryParams,
  CreatorCard,
  CreatorRole,
  NewCreatorInput,
} from '../types';

export const adminService = {
  async getAllReports(
    params?: AdminReportsQueryParams,
  ): Promise<PaginatedResponse<Record<string, unknown>>> {
    const searchParams = new URLSearchParams();

    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    if (params?.search) searchParams.set('search', params.search);
    if (params?.status) searchParams.set('status', params.status);
    if (params?.creatorId) searchParams.set('creator_id', params.creatorId);
    if (params?.dateFrom) searchParams.set('date_from', params.dateFrom);
    if (params?.dateTo) searchParams.set('date_to', params.dateTo);
    if (params?.issue) searchParams.set('issue', params.issue);

    const queryString = searchParams.toString();
    const url = queryString ? `/admin/reports?${queryString}` : '/admin/reports';

    const response = await apiClient.get<PaginatedResponse<Record<string, unknown>>>(url);

    return response.data;
  },

  async getReportDetails(id: string): Promise<Record<string, unknown>> {
    const response = await apiClient.get<Record<string, unknown>>(`/admin/reports/${id}`);

    return response.data;
  },

  async getAllCreators(): Promise<AdminCreator[]> {
    const response = await apiClient.get<Array<Record<string, unknown>>>('/admin/creators');

    return response.data.map((c) => ({
      id: c.id as string,
      login: c.login as string,
      full_name: c.fullName as string,
      role: c.role === 'admin' ? 'admin' : 'creator',
      created_at: c.createdAt as string,
      disabled_at: (c.disabledAt as string | null) ?? null,
      must_change_password: Boolean(c.mustChangePassword),
      report_count: Number(c.reportCount ?? 0),
      last_active_at: (c.lastActiveAt as string | null) ?? null,
      live_sessions: Number(c.liveSessions ?? 0),
    }));
  },

  /**
   * Передать заключение работнику. Эксперт подбирается у него по ФИО
   * (`expertCreated` — такого не было, создана копия).
   */
  async transferReport(id: string, creatorId: string): Promise<{ expertCreated: boolean }> {
    const response = await apiClient.patch<{ expertCreated: boolean }>(
      `/admin/reports/${id}/owner`,
      { creatorId },
    );
    return response.data;
  },

  /** Журнал действий офиса, новые сверху. */
  async getEvents(params: {
    page: number;
    creatorId?: string;
    action?: ReportEventAction;
  }): Promise<PaginatedResponse<ReportEvent>> {
    const search = new URLSearchParams({ page: String(params.page), limit: '30' });
    if (params.creatorId) search.set('creator_id', params.creatorId);
    if (params.action) search.set('action', params.action);
    const response = await apiClient.get<PaginatedResponse<ReportEvent>>(
      `/admin/events?${search.toString()}`,
    );
    return response.data;
  },

  async getCreatorCard(id: string): Promise<CreatorCard> {
    const response = await apiClient.get<CreatorCard>(`/admin/creators/${id}`);
    return response.data;
  },

  /** Новый сотрудник; временный пароль приходит один раз. */
  async createCreator(input: NewCreatorInput): Promise<{ id: string; temporary_password: string }> {
    const response = await apiClient.post<{ id: string; temporary_password: string }>(
      '/admin/creators',
      input,
    );
    return response.data;
  },

  /** Новый временный пароль; все сеансы сотрудника завершаются. */
  async resetCreatorPassword(id: string): Promise<string> {
    const response = await apiClient.post<{ temporary_password: string }>(
      `/admin/creators/${id}/reset-password`,
    );
    return response.data.temporary_password;
  },

  async disableCreator(id: string): Promise<void> {
    await apiClient.post(`/admin/creators/${id}/disable`);
  },

  async enableCreator(id: string): Promise<void> {
    await apiClient.post(`/admin/creators/${id}/enable`);
  },

  async updateCreatorRole(id: string, role: CreatorRole): Promise<void> {
    await apiClient.patch(`/admin/creators/${id}/role`, { role });
  },

  /** Завершить все сеансы сотрудника: на всех его устройствах — вход заново. */
  async revokeCreatorSessions(id: string): Promise<number> {
    const response = await apiClient.post<{ revoked: number }>(
      `/admin/creators/${id}/sessions/revoke`,
    );
    return response.data.revoked;
  },

  async getTemplateInfo(): Promise<{
    exists: boolean;
    name: string;
    size: number;
    lastModified: string;
  }> {
    const response = await apiClient.get('/admin/template');
    return response.data;
  },
};
