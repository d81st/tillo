import type { InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authService } from '@/features/auth/api/authApi';
import apiClient from '@/shared/api/client';

/**
 * Bodiless auth calls must not send the literal `"null"`: with the JSON
 * Content-Type axios serializes `null` to `"null"`, and the backend's strict
 * JSON parser rejects it, which broke logout and silent session refresh.
 */
describe('authService bodiless requests', () => {
  const sent: InternalAxiosRequestConfig[] = [];
  const originalAdapter = apiClient.defaults.adapter;

  beforeEach(() => {
    sent.length = 0;
    apiClient.defaults.adapter = async (config) => {
      sent.push(config);
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    };
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
  });

  it('refreshSession sends POST /session/refresh without a body', async () => {
    await authService.refreshSession();

    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('post');
    expect(sent[0]?.url).toBe('/session/refresh');
    expect(sent[0]?.data).toBeUndefined();
  });

  it('logout sends POST /session/logout without a body', async () => {
    await authService.logout();

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('/session/logout');
    expect(sent[0]?.data).toBeUndefined();
  });
});
