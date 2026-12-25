import { createMemo, type Accessor } from 'solid-js';
import { useAuth } from '../../shared/auth';
import { useTerms } from '../../shared/industry.terms';
import { cashLinesFor, type CashLinesApi } from './reports.cashlines';

/** Строки кассы (правила — reports.cashlines.ts): пересчитываются при смене модулей */
export function createCashLines(): Accessor<CashLinesApi> {
  const { hasModule } = useAuth();
  const terms = useTerms();
  return createMemo(() => cashLinesFor(hasModule, terms()));
}
