import { rpc } from '@/shared/rpc';
import { liveData } from '@/solid/shared/hooks';

/** Список клиентов по поиску (источник — строка поиска; раздел открывается с пустой) — для страницы и маршрута */
export const customersList = liveData({
  queryKey: ['customers.list'],
  fetch: (text: string) => rpc.customers.list({ q: text, limit: 200 }),
  topics: ['customers', 'debts'],
  key: 'id',
  first: '',
});
