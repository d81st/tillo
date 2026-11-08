import type { Permission, Role } from '../../shared/types';

export interface StaffUser {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  permissions: Permission[];
  customized: boolean;
  discountLimitPct: number;
  writeoffLimit: number | null;
  /** Салон: работает мастером и его процент от услуг */
  isMaster: boolean;
  commissionPct: number;
  /** Входит общим логином из другого своего бизнеса: пароль здесь не меняется */
  sharedLogin?: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  onShift: boolean;
}
