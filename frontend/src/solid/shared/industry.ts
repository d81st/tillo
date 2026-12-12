import type { Accessor } from 'solid-js';
import { termsFor, type Terms } from '../../shared/industry.terms';
import type { Industry } from '../../shared/types';
import { useAuth } from './auth';

/** Слова на экране по отрасли (как useTerms у React): «Бар» в клубе, «Касса» в магазине — живые, по входу */
export function useTerms(): Accessor<Terms> {
  const { user } = useAuth();
  return () => termsFor((user()?.industry as Industry | undefined) ?? 'game_club');
}
