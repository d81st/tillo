import { describe, expect, it } from 'vitest';
import { DownloadError } from '@/shared/lib/download';

describe('DownloadError', () => {
  it('shows the server explanation, e.g. the download limit', () => {
    const err = new DownloadError(429, {
      error: 'Документ собирается слишком часто: не больше 5 раз в минуту. Подождите 42 с.',
    });
    expect(err.message).toMatch(/Подождите 42 с/);
  });

  it('falls back to a plain message for technical errors', () => {
    expect(new DownloadError(500, { error: 'Internal server error' }).message).toBe('Не удалось скачать документ');
    expect(new DownloadError(500, null).message).toBe('Не удалось скачать документ');
  });
});
