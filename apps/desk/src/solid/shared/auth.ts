import type { ModuleKey, Permission, User } from '../../shared/types';
import { useShell } from '../shell';

/**
 * Вход и права для страницы на Solid — живые: user() и проверки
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
    /** Владелец-наблюдатель: смотрит, но руками ничего не делает. Включил «Я сам работаю за кассой» — уже нет */
    watches: (): boolean => auth().user?.role === 'owner' && !auth().user?.ownerWorks,
    can: (perm: Permission) => auth().can(perm),
    canAny: (...perms: Permission[]) => auth().canAny(...perms),
    hasModule: (m: ModuleKey) => auth().hasModule(m),
  };
}
