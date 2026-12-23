import { formatUZS } from './format';
import type { ActivityItem } from './screens';

const METHOD: Record<string, string> = { cash: 'наличными', card: 'картой', online: 'онлайн по QR', transfer: 'переводом', debt: 'в долг', mixed: 'частями', membership: 'абонементом', certificate: 'сертификатом' };

/** «50 000 сум наличными» — сумма и способ события ленты «Только что» */
export function activityPaid(r: ActivityItem): string {
  const money = r.amount !== null ? formatUZS(r.amount) : '';
  const how = r.method ? METHOD[r.method] ?? '' : '';
  return [money, how].filter(Boolean).join(' ');
}
