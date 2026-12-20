import { rpc } from '@/shared/rpc';
import { liveData } from '@/solid/shared/hooks';

/** Сотрудники с правами и отметкой «на смене» — для страницы и маршрута */
export const staffList = liveData({ queryKey: ['users.list'], fetch: () => rpc.users.list(), topics: ['users', 'shifts'] });
