import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportsQueryParams } from '@/features/reports/api/reportApi';
import type { Report } from '@/features/reports/types';

vi.mock('@/shared/notifications/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/app/routing/AppLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const getReports = vi.fn();
const deleteReport = vi.fn();
vi.mock('@/features/reports/api/reportApi', () => ({
  reportService: {
    getReports: (params: ReportsQueryParams, config?: unknown) => getReports(params, config),
    deleteReport: (id: string) => deleteReport(id),
  },
}));

const downloadDocument = vi.fn();
vi.mock('@/features/reports/api/documentApi', () => ({
  documentService: {
    downloadDocument: (url: string, name: string) => downloadDocument(url, name),
  },
}));

import Dashboard from '@/features/reports/ui/Dashboard';

function report(overrides: Partial<Report>): Report {
  return {
    id: 'id',
    status: 'incomplete',
    current_step: 1,
    expert_id: 'e',
    report_number: '1',
    report_date: '2026-05-11',
    application_date: '2026-05-08',
    created_at: '2026-05-08',
    updated_at: '2026-05-08',
    ...overrides,
  };
}

function page(data: Report[], total = data.length, totalPages = 1, current = 1) {
  return { data, pagination: { page: current, limit: 12, total, totalPages } };
}

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const incompleteReports = [
  report({ id: 'inc-1', report_number: 'D-1', current_step: 3, car_model: 'Nexia' }),
];
const completeReports = [
  report({ id: 'cmp-1', report_number: 'C-1', status: 'complete', current_step: 5 }),
];

beforeEach(() => {
  getReports.mockImplementation(async (params: ReportsQueryParams) =>
    params.status === 'complete' ? page(completeReports) : page(incompleteReports),
  );
  deleteReport.mockResolvedValue(undefined);
  downloadDocument.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Dashboard sections', () => {
  it('requests both sections independently with limit 12', async () => {
    renderDashboard();
    await waitFor(() => expect(getReports).toHaveBeenCalledTimes(2));
    const statuses = getReports.mock.calls.map(([params]) => params.status).sort();
    expect(statuses).toEqual(['complete', 'incomplete']);
    for (const [params] of getReports.mock.calls) {
      expect(params.limit).toBe(12);
      expect(params.page).toBe(1);
    }
  });

  it('shows incomplete reports with progress and delete, complete ones with download', async () => {
    renderDashboard();

    const incomplete = await screen.findByTestId('dashboard-section-incomplete');
    const incCard = await within(incomplete).findByTestId('report-card-inc-1');
    expect(within(incCard).getByText('3/5')).toBeTruthy();
    expect(within(incCard).getByText('Nexia')).toBeTruthy();
    expect(within(incCard).getByRole('button', { name: /Удалить/ })).toBeTruthy();
    expect(within(incCard).queryByRole('button', { name: /Скачать/ })).toBeNull();

    const complete = screen.getByTestId('dashboard-section-complete');
    const cmpCard = await within(complete).findByTestId('report-card-cmp-1');
    expect(within(cmpCard).getByRole('button', { name: /Скачать/ })).toBeTruthy();
    expect(within(cmpCard).queryByRole('button', { name: /Удалить/ })).toBeNull();
    expect(within(cmpCard).queryByText('5/5')).toBeNull();

    expect(screen.getByText('Всего: 2')).toBeTruthy();
  });

  it('downloads straight from the card and deletes from the incomplete card', async () => {
    renderDashboard();
    const cmpCard = await screen.findByTestId('report-card-cmp-1');
    fireEvent.click(within(cmpCard).getByRole('button', { name: /Скачать/ }));
    await waitFor(() =>
      expect(downloadDocument).toHaveBeenCalledWith('/api/reports/cmp-1/download', 'report_C-1.docx'),
    );

    const incCard = screen.getByTestId('report-card-inc-1');
    fireEvent.click(within(incCard).getByRole('button', { name: /Удалить/ }));
    // Окно подтверждения shadcn: без подтверждения ничего не удаляется.
    const dialog = await screen.findByRole('alertdialog');
    // Удалить можно, только введя номер заключения.
    const confirm = within(dialog).getByRole('button', { name: 'Удалить' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'D-1' } });
    expect(confirm.disabled).toBe(false);
    expect(deleteReport).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(deleteReport).toHaveBeenCalledWith('inc-1'));
  });

  it('renders a separate empty state per section', async () => {
    getReports.mockImplementation(async (params: ReportsQueryParams) =>
      params.status === 'complete' ? page([]) : page(incompleteReports),
    );
    renderDashboard();
    expect(await screen.findByText('Нет заполненных заключений')).toBeTruthy();
    expect(screen.queryByText('Нет черновиков в работе')).toBeNull();
    await screen.findByTestId('report-card-inc-1');
  });

  it('paginates sections independently', async () => {
    getReports.mockImplementation(async (params: ReportsQueryParams) =>
      params.status === 'complete'
        ? page(completeReports, 24, 2, params.page ?? 1)
        : page(incompleteReports),
    );
    renderDashboard();
    const complete = await screen.findByTestId('dashboard-section-complete');
    const next = await within(complete).findByRole('button', { name: /Вперёд/ });
    fireEvent.click(next);
    await waitFor(() =>
      expect(getReports).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'complete', page: 2 }),
        expect.anything(),
      ),
    );
    expect(getReports).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: 'incomplete', page: 2 }),
      expect.anything(),
    );
    const incomplete = screen.getByTestId('dashboard-section-incomplete');
    expect(within(incomplete).queryByRole('button', { name: /Вперёд/ })).toBeNull();
  });
});
