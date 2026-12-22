import type { ModuleKey, Permission, User } from '../../shared/types';
import { useShell } from '../shell';

/**
 * Вход и права для страницы на Solid — как useAuth у React (shared/auth.tsx), но живые: user() и проверки
 * читают сигнал оболочки, поэтому разметка обновляется сама, когда меняются пользователь, права или модули.
 */
export function useAuth() {
  const { auth, switchBusiness, enterBusiness, login, loginCode, logout, reloadUser } = useShell();
  return {
    switchBusiness,
    enterBusiness,
    login,
    loginCode,
    logout,
    reloadUser,
    user: (): User | null => auth().user,
    can: (perm: Permission) => auth().can(perm),
    canAny: (...perms: Permission[]) => auth().canAny(...perms),
    hasModule: (m: ModuleKey) => auth().hasModule(m),
  };
}
