import { createMemo, type Accessor } from 'solid-js';
import { useAuth } from '../../solid/shared/auth';
import { useTerms } from '../../solid/shared/industry';
import { cashLinesFor, type CashLinesApi } from './reports.cashlines';

/** Строки кассы для экранов на Solid (правила — reports.cashlines.ts): пересчитываются при смене модулей */
export function createCashLines(): Accessor<CashLinesApi> {
  const { hasModule } = useAuth();
  const terms = useTerms();
  return createMemo(() => cashLinesFor(hasModule, terms()));
}
