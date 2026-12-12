import { createMemo, type Accessor } from 'solid-js';
import { screens, type CustomerScreen } from '../../shared/screens';
import type { ModuleKey } from '../../shared/types';
import { useAuth } from '../../solid/shared/auth';

/** Части «Клиентов» от включённых модулей (как useCustomerModules у React): колонки, хвост строки, скидка, разделы, действия */
export function createCustomerModules(): Accessor<CustomerScreen[]> {
  const { hasModule } = useAuth();
  return createMemo(() => screens().flatMap((s) => (s.customer && hasModule(s.module as ModuleKey) ? [s.customer] : [])));
}
