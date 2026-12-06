import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/db/index.js', () => ({ db: {} }));

import { describeDevice } from '../../../src/modules/auth/deviceName.js';
import { TRUST_HOURS, trustedFrom } from '../../../src/modules/auth/sessions.service.js';

describe('describeDevice', () => {
  it('recognises common browsers and systems', () => {
    expect(
      describeDevice(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36',
      ),
    ).toEqual({ browser: 'Chrome', os: 'Windows', mobile: false });
    expect(
      describeDevice(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ browser: 'Safari', os: 'iPhone', mobile: true });
    expect(
      describeDevice(
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 YaBrowser/24.10 Mobile Safari/537.36',
      ).browser,
    ).toBe('Яндекс Браузер');
    expect(
      describeDevice(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36 Edg/129.0',
      ).browser,
    ).toBe('Edge');
  });

  it('copes with an empty user agent', () => {
    expect(describeDevice(null)).toEqual({ browser: 'неизвестно', os: 'неизвестно', mobile: false });
  });
});

describe('trustedFrom', () => {
  it('allows managing other sessions only after the trust period', () => {
    const login = new Date('2026-10-01T10:00:00Z');
    expect(trustedFrom(login).getTime() - login.getTime()).toBe(TRUST_HOURS * 3_600_000);
  });
});
