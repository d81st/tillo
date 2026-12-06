import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import PrivateRoute, { adminFallback } from '@/app/routing/PrivateRoute';
import { useAuthStore } from '@/features/auth/model/useAuthStore';

function renderAt(path: string) {
  const page = (name: string, workerOnly = false) => (
    <PrivateRoute workerOnly={workerOnly}>
      <p>{name}</p>
    </PrivateRoute>
  );
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={page('dashboard', true)} />
        <Route path="/report/new" element={page('new report', true)} />
        <Route path="/report/:id" element={page('wizard', true)} />
        <Route path="/report/:id/view" element={page('view')} />
        <Route path="/admin" element={<p>admin</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('administrator only views reports', () => {
  afterEach(() => useAuthStore.getState().logout());

  it('maps worker pages to the admin home or the read-only view', () => {
    expect(adminFallback('/')).toBe('/admin');
    expect(adminFallback('/report/new')).toBe('/admin');
    expect(adminFallback('/report/abc')).toBe('/report/abc/view');
  });

  it('sends an administrator from the wizard to the read-only view', () => {
    useAuthStore.getState().setAuth({ id: 'a', full_name: 'Админ', role: 'admin' });
    renderAt('/report/abc');
    expect(screen.getByText('view')).toBeTruthy();
  });

  it('sends an administrator from the dashboard to the admin page', () => {
    useAuthStore.getState().setAuth({ id: 'a', full_name: 'Админ', role: 'admin' });
    renderAt('/');
    expect(screen.getByText('admin')).toBeTruthy();
  });

  it('keeps a worker on the wizard', () => {
    useAuthStore.getState().setAuth({ id: 'w', full_name: 'Работник', role: 'creator' });
    renderAt('/report/abc');
    expect(screen.getByText('wizard')).toBeTruthy();
  });
});
