import apiClient from '@/shared/api/client';
import type { PaginatedResponse } from '@/shared/api/types';
import { normalizeReport, toApiStep2, toApiStep3, toApiStep4 } from '../lib/reportMapper';
import { applySummary } from '../model/summaryCache';
import type {
  Report,
  ReportEvent,
  ReportStatus,
  ReportSummary,
  Step1Data,
  Step2Data,
  Step3Data,
  Step4Data,
  Step5Data,
} from '../types';

export interface ReportsQueryParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: ReportStatus;
}

/** Подсказки названий запчастей (`GET /api/reports/spare-part-suggestions`). */
export interface SparePartSuggestions {
  history: {
    name: string;
    price: number;
    car_model: string | null;
    same_model: boolean;
    used_at: string | null;
  }[];
  dictionary: { name: string; hint: string }[];
}

export const reportService = {
  async getReports(
    params?: ReportsQueryParams,
    config?: { background?: boolean; silent?: boolean },
  ): Promise<PaginatedResponse<Report>> {
    const searchParams = new URLSearchParams();

    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    if (params?.search) searchParams.set('search', params.search);
    if (params?.status) searchParams.set('status', params.status);

    const queryString = searchParams.toString();
    const url = queryString ? `/reports?${queryString}` : '/reports';
    const response = await apiClient.get<PaginatedResponse<Record<string, unknown>>>(url, config);

    return {
      data: response.data.data.map(normalizeReport),
      pagination: response.data.pagination,
    };
  },

  /**
   * Каталог запчастей: что эксперты офиса уже вписывали (последняя цена,
   * сначала по этой модели) и части из справочника.
   */
  async getSparePartSuggestions(model: string | undefined): Promise<SparePartSuggestions> {
    const params = new URLSearchParams();
    if (model) params.set('model', model);
    const response = await apiClient.get<SparePartSuggestions>(
      `/reports/spare-part-suggestions?${params}`,
      { background: true, silent: true },
    );
    return response.data;
  },

  /** Занятые на дату порядковые номера и следующий свободный (без оверлея и тостов). */
  async getNumberInfo(
    date: string,
    excludeId?: string,
  ): Promise<{ taken: number[]; next: number }> {
    const params = new URLSearchParams({ date });
    if (excludeId) params.set('exclude', excludeId);
    const response = await apiClient.get<{ taken: number[]; next: number }>(
      `/reports/number-info?${params}`,
      { background: true, silent: true },
    );
    return response.data;
  },

  /** Что осталось заполнить и итоги (фоновый запрос, без оверлея). */
  async getSummary(id: string): Promise<ReportSummary> {
    const response = await apiClient.get<ReportSummary>(`/reports/${id}/summary`, {
      background: true,
    });
    return response.data;
  },

  async getReport(id: string): Promise<Record<string, unknown>> {
    const response = await apiClient.get<Record<string, unknown>>(`/reports/${id}`);

    return response.data;
  },

  async createReport(step1Data: Step1Data): Promise<Report> {
    const response = await apiClient.post<Record<string, unknown>>('/reports', step1Data);

    return normalizeReport({ ...response.data, ...step1Data });
  },

  /** Шаг 1 уже созданного заключения: правка без создания копии. */
  async updateStep1(
    id: string,
    step1Data: Step1Data,
    config?: { background?: boolean },
  ): Promise<void> {
    applySummary(id, (await apiClient.patch(`/reports/${id}/step-1`, step1Data, config)).data);
  },

  async updateStep2(id: string, step2Data: Step2Data): Promise<void> {
    applySummary(id, (await apiClient.patch(`/reports/${id}/step-2`, toApiStep2(step2Data))).data);
  },

  async updateStep3(id: string, step3Data: Step3Data): Promise<void> {
    applySummary(id, (await apiClient.patch(`/reports/${id}/step-3`, toApiStep3(step3Data))).data);
  },

  async updateStep4(id: string, step4Data: Step4Data): Promise<void> {
    applySummary(id, (await apiClient.patch(`/reports/${id}/step-4`, toApiStep4(step4Data))).data);
  },

  async updateStep5(id: string, step5Data: Step5Data): Promise<void> {
    void step5Data;
    applySummary(id, (await apiClient.patch(`/reports/${id}/step-5`, { currentStep: 5 })).data);
  },

  /**
   * Фоновое сохранение черновика: `PATCH /api/reports/:id/autosave` с любым
   * набором полей (имена как на сервере). Без оверлея и тостов.
   */
  async autosaveFields(id: string, payload: Record<string, unknown>): Promise<void> {
    const response = await apiClient.patch(`/reports/${id}/autosave`, payload, {
      background: true,
    });
    applySummary(id, response.data);
  },

  /** Удалить заключение; уже скачанное — только с причиной (она остаётся в журнале). */
  async deleteReport(id: string, reason?: string): Promise<void> {
    await apiClient.delete(`/reports/${id}`, reason ? { data: { reason } } : undefined);
  },

  /** Журнал действий: кто и когда создал, изменил, скачал, передал. */
  async getEvents(id: string): Promise<ReportEvent[]> {
    const response = await apiClient.get<ReportEvent[]>(`/reports/${id}/events`, {
      background: true,
    });
    return response.data;
  },
};
