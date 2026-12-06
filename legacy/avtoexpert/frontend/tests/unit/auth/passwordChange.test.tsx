import { render, screen } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import PrivateRoute from '@/app/routing/PrivateRoute';
import { newPasswordProblem } from '@/features/auth/lib/password';
import { useAuthStore } from '@/features/auth/model/useAuthStore';
import apiClient from '@/shared/api/client';

const user = { id: 'u1', login: 'valiev', full_name: 'Валиев А.', role: 'creator' as const };

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>login page</p>} />
        <Route
          path="/"
          element={
            <PrivateRoute>
              <p>dashboard</p>
            </PrivateRoute>
          }
        />
        <Route
          path="/change-password"
          element={
            <PrivateRoute>
              <p>change password page</p>
            </PrivateRoute>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('temporary password', () => {
  afterEach(() => useAuthStore.getState().logout());

  it('sends a user with a temporary password to the change-password page', () => {
    useAuthStore.getState().setAuth({ ...user, must_change_password: true });
    renderAt('/');
    expect(screen.getByText('change password page')).toBeTruthy();
  });

  it('lets a user with a normal password through', () => {
    useAuthStore.getState().setAuth({ ...user, must_change_password: false });
    renderAt('/');
    expect(screen.getByText('dashboard')).toBeTruthy();
  });
});

describe('403 password_change_required from the server', () => {
  const originalAdapter = apiClient.defaults.adapter;

  beforeEach(() => {
    useAuthStore.getState().setAuth({ ...user, must_change_password: false });
    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const response = {
        data: { error: 'password_change_required' },
        status: 403,
        statusText: 'Forbidden',
        headers: {},
        config,
      } as AxiosResponse;
      throw new AxiosError('Forbidden', 'ERR_BAD_REQUEST', config, null, response);
    };
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    useAuthStore.getState().logout();
  });

  it('marks the profile so the router shows the change-password page', async () => {
    await expect(apiClient.get('/reports')).rejects.toBeInstanceOf(AxiosError);
    expect(useAuthStore.getState().user?.must_change_password).toBe(true);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });
});

describe('newPasswordProblem (same rules as the server)', () => {
  it('accepts letters with digits, rejects weak passwords', () => {
    expect(newPasswordProblem('mashina2026', 'valiev')).toBeNull();
    expect(newPasswordProblem('Машина2026', 'valiev')).toBeNull();
    expect(newPasswordProblem('abc123', 'valiev')).toMatch(/не короче/);
    expect(newPasswordProblem('abcdefghij', 'valiev')).toMatch(/цифры/);
    expect(newPasswordProblem('12345678901', 'valiev')).toMatch(/цифры/);
    expect(newPasswordProblem('Valiev2026', 'valiev')).toMatch(/логин/);
  });
});
