import type { TrustStatus } from '../lib/credit.js';

/**
 * Клиент в списке и карточке — как его отдаёт сервис. Даты здесь `Date`; функции (`customers.server.ts`) отдают их
 * строками через `isoDates`, и экран берёт тип оттуда (`rpc.customers.list`).
 */
export interface Customer {
  id: number;
  name: string;
  phone: string;
  note: string;
  defaultDiscountPct: number;
  isActive: boolean;
  /** null — клиент другого бизнеса группы (его карточки здесь ещё нет) */
  createdAt: Date | null;
  debt: number;
  trustStatus: TrustStatus;
  /** Личный лимит; null — лимит по статусу из настроек клуба */
  personalLimit: number | null;
  guarantorId: number | null;
  consentAt: Date | null;
  visits?: number;
  lastVisit?: Date | null;
  /** Клиент другого бизнеса группы (общие клиенты): название того бизнеса */
  fromGroup?: string;
}
