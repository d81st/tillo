/** Error raised when the download endpoint answers with a non-2xx status. */
export class DownloadError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    // Сервер объясняет отказ по-русски (например, «собирается слишком часто»).
    const serverMessage = (body as { error?: unknown } | null)?.error;
    super(
      typeof serverMessage === 'string' && /[а-яё]/i.test(serverMessage)
        ? serverMessage
        : 'Не удалось скачать документ',
    );
    this.name = 'DownloadError';
    this.status = status;
    this.body = body;
  }
}

/**
 * Downloads a file to disk. Authentication comes from the HttpOnly cookie, so
 * the native `fetch` with `credentials: 'include'` is enough.
 */
export async function downloadBlob(downloadUrl: string, filename: string): Promise<void> {
  let response = await fetch(downloadUrl, { credentials: 'include' });
  // Вход истёк (15 минут без запросов): продлить и повторить один раз.
  if (response.status === 401) {
    const { authService } = await import('@/features/auth/api/authApi');
    await authService.refreshSession();
    response = await fetch(downloadUrl, { credentials: 'include' });
  }

  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // non-JSON error body
    }
    throw new DownloadError(response.status, body);
  }

  const blob = await response.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = objectUrl;
  link.download = filename.endsWith('.docx') ? filename : `${filename}.docx`;

  document.body.appendChild(link);
  link.click();
  window.URL.revokeObjectURL(objectUrl);
  document.body.removeChild(link);
}
