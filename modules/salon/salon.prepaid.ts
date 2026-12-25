import type { PrepaidState } from './salon.types.js';

/** Состояние проданного абонемента или сертификата; left — сколько визитов или денег осталось */
export function prepaidState(r: Record<string, unknown>, left: number): PrepaidState {
  if (r.status === 'cancelled') return 'cancelled';
  if (left <= 0) return 'used';
  return r.expires_at instanceof Date && r.expires_at.getTime() < Date.now() ? 'expired' : 'active';
}
