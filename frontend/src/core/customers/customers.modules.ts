import { useAuth } from '../../shared/auth';
import { screens, type CustomerScreen } from '../../shared/screens';
import type { ModuleKey } from '../../shared/types';

/** Части «Клиентов» от включённых модулей: колонки, хвост строки, скидка по умолчанию */
export function useCustomerModules(): CustomerScreen[] {
  const { hasModule } = useAuth();
  return screens().flatMap((s) => (s.customer && hasModule(s.module as ModuleKey) ? [s.customer] : []));
}
