/** Раздел «memberships»: абонементы — предоплаченные часы на клиенте. */
export { default as MembershipPlansCard } from './components/MembershipPlansCard';
export { hoursText, coverage } from './memberships.model';
export * as membershipsApi from './memberships.api';
export { type Membership, type MembershipPlan } from './memberships.types';
