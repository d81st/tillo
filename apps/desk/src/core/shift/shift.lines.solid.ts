import { createMemo, type Accessor } from 'solid-js';
import { useAuth } from '../../solid/shared/auth';
import { useTerms } from '../../solid/shared/industry';
import { cashLinesFor, type CashLinesApi } from './shift.cashlines';

/** Строки кассы для экранов на Solid (правила — shift.cashlines.ts, общие с React): пересчитываются при смене модулей */
export function createCashLines(): Accessor<CashLinesApi> {
  const { hasModule } = useAuth();
  const terms = useTerms();
  return createMemo(() => cashLinesFor(hasModule, terms()));
}
