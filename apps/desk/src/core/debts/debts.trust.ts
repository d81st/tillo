import type { TrustStatus } from '../../shared/types';

/** Цвета уровней доверия: зелёный → серый → янтарный → красный (переменные --trust и --trust-soft для детей) */
export const trustVars: Record<TrustStatus, string> = {
  reliable: '[--trust:var(--in)] [--trust-soft:var(--in-soft)]',
  normal: '[--trust:var(--muted)] [--trust-soft:rgba(139,147,165,0.12)]',
  watch: '[--trust:var(--debt)] [--trust-soft:var(--debt-soft)]',
  stop: '[--trust:var(--out)] [--trust-soft:var(--out-soft)]',
};

export const TRUST_ORDER: TrustStatus[] = ['reliable', 'normal', 'watch', 'stop'];
