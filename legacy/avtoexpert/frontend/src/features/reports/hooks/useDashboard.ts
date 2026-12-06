import type { AxiosError } from 'axios';
import { useEffect, useState } from 'react';
import { type UseFormRegister, useForm, useWatch } from 'react-hook-form';
import { sanitizeErrorMessage } from '@/shared/api/error-mapping';
import { notify } from '@/shared/notifications/notify';
import { useDeleteReportMutation, useReportsQuery } from '../model/reportQueries';
import type { Report, ReportStatus } from '../types';

const SEARCH_DEBOUNCE_MS = 300;
/** 12 cards fill 2/3/4-column grids evenly. */
export const DASHBOARD_PAGE_SIZE = 12;

interface SearchForm {
  search: string;
}

export interface Pagination {
  total: number;
  page: number;
  totalPages: number;
  limit: number;
}

/** One dashboard section: its own query and pagination. */
export interface DashboardSectionState {
  status: ReportStatus;
  reports: Report[];
  pagination: Pagination | null;
  page: number;
  setPage: (page: number) => void;
  /** True only on the very first load, when nothing is cached yet. */
  isInitialLoading: boolean;
  isFetching: boolean;
  /** Persistent error shown inline when there is nothing cached to display. */
  error: string | null;
}

export interface UseDashboardReturn {
  incomplete: DashboardSectionState;
  complete: DashboardSectionState;
  isFetching: boolean;
  searchQuery: string;
  handleClearSearch: () => void;
  handleDeleteReport: (reportId: string) => Promise<void>;
  isDeletePending: boolean;
  register: UseFormRegister<SearchForm>;
}

function useSection(status: ReportStatus, search: string): DashboardSectionState {
  const [page, setPage] = useState(1);
  const query = useReportsQuery({
    page,
    search: search || undefined,
    status,
    limit: DASHBOARD_PAGE_SIZE,
  });

  // With cached data a failed refetch is reported as a toast and the list stays.
  const errorMessage = query.error ? sanitizeErrorMessage(query.error as AxiosError) : null;
  useEffect(() => {
    if (query.isError && query.data !== undefined && errorMessage) {
      notify.error(errorMessage);
    }
  }, [query.isError, query.data, errorMessage]);

  return {
    status,
    reports: query.data?.data ?? [],
    pagination: query.data?.pagination ?? null,
    page,
    setPage,
    isInitialLoading: query.isLoading && !query.data,
    isFetching: query.isFetching,
    error: query.isError && query.data === undefined ? errorMessage : null,
  };
}

export function useDashboard(): UseDashboardReturn {
  const [searchQuery, setSearchQuery] = useState('');

  const { register, control, reset } = useForm<SearchForm>({
    defaultValues: { search: '' },
  });

  const watchedSearch = useWatch({ control, name: 'search' }) ?? '';
  const trimmed = watchedSearch.trim();

  const incomplete = useSection('incomplete', searchQuery);
  const complete = useSection('complete', searchQuery);
  const { setPage: setIncompletePage } = incomplete;
  const { setPage: setCompletePage } = complete;

  // Debounced commit of the search input; a new search resets both sections to page 1.
  useEffect(() => {
    if (trimmed === searchQuery) return;

    const timer = setTimeout(() => {
      setSearchQuery(trimmed);
      setIncompletePage(1);
      setCompletePage(1);
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [trimmed, searchQuery, setIncompletePage, setCompletePage]);

  const deleteReportMutation = useDeleteReportMutation();

  const handleClearSearch = () => {
    reset({ search: '' });
    setSearchQuery('');
    setIncompletePage(1);
    setCompletePage(1);
  };

  // Подтверждение — окно ConfirmButton на карточке.
  const handleDeleteReport = async (reportId: string) => {
    await deleteReportMutation.mutateAsync(reportId);
  };

  return {
    incomplete,
    complete,
    isFetching: incomplete.isFetching || complete.isFetching,
    searchQuery,
    handleClearSearch,
    handleDeleteReport,
    isDeletePending: deleteReportMutation.isPending,
    register,
  };
}
