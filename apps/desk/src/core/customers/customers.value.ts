import type { TrustStatus } from '../../shared/types';

/** Клиент в форме (CustomerPicker на React и Solid): из справочника (customerId) или новый — имя и телефон */
export interface CustomerValue {
  customerId?: number;
  customerName: string;
  phone: string;
  discountPct?: number;
  debt?: number;
  trustStatus?: TrustStatus;
}

export const emptyCustomer: CustomerValue = { customerName: '', phone: '' };
