import { can, type AuthUser } from '../../middleware/auth.js';

export const SEE = ['orders.manage', 'orders.pay', 'kitchen.view', 'reports.view'] as const;

/** Отменить позицию после кухни — кассир или администратор, с причиной (блюдо могли уже приготовить) */
export function canCancelSent(user: AuthUser) {
  return can(user, 'orders.pay') || can(user, 'session.void');
}
