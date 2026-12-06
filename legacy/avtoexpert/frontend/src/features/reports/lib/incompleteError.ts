import type { AxiosError } from 'axios';
import { fieldLabel } from './sections';

interface IncompleteBody {
  error?: string;
  details?: { missing_fields?: string[] };
}

/**
 * Builds the message for a 409 `report_not_complete` response, listing the
 * fields that still need to be filled. Returns `null` for any other error.
 */
export function describeIncompleteError(error: unknown): string | null {
  const axiosErr = error as Partial<AxiosError<IncompleteBody>> | undefined;
  const status = axiosErr?.response?.status ?? (error as { status?: number })?.status;
  const body = axiosErr?.response?.data ?? (error as { body?: IncompleteBody })?.body;
  if (status !== 409 || body?.error !== 'report_not_complete') return null;

  const missing = body.details?.missing_fields ?? [];
  if (missing.length === 0) return 'Заключение заполнено не полностью';
  const labels = missing.map(fieldLabel).join(', ');
  return `Заполните поля: ${labels}`;
}
