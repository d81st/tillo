import { useAuth } from '../../shared/auth';
import { useTerms } from '../../shared/industry';
import { cashLinesFor } from './shift.cashlines';

/** Строки кассы для экранов на React (правила — shift.cashlines.ts, общие с Solid) */
export function useCashLines() {
  const { hasModule } = useAuth();
  return cashLinesFor(hasModule, useTerms());
}
