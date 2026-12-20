import type { rpc } from '@/shared/rpc';

/** Сотрудник в списке — тип с сервера (`rpc.users.list`, даты — строками) */
export type StaffUser = Awaited<ReturnType<typeof rpc.users.list>>['users'][number];
