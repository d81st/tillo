import type { rpc } from '@/shared/rpc';

/** Типы долгов — с сервера (`apps/hub/src/core/debts/debts.types.ts`), через функции `rpc.debts.*`; даты — строками */
type Out<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;

export type Debtor = Out<typeof rpc.debts.debtors>['rows'][number];
export type ApprovalRow = Out<typeof rpc.debts.approvals>['rows'][number];
export type ReviewStatus = ApprovalRow['status'];
export type DebtHistory = Out<typeof rpc.debts.ledger>;
export type CallRow = Out<typeof rpc.debts.calls>['rows'][number];
