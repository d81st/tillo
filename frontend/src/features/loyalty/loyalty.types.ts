export interface LoyaltyStatus {
  on: boolean;
  earnPct: number;
  maxRedeemPct: number;
  /** Баллы общие в группе бизнесов — её название */
  group?: string | null;
}

export interface LoyaltyEntry {
  id: number;
  delta: number;
  reason: string;
  kind: 'earn' | 'redeem' | 'adjust';
  createdAt: string;
  by: string | null;
}

export interface CustomerLoyalty extends LoyaltyStatus {
  balance: number;
  canRedeem: number | null;
  entries: LoyaltyEntry[];
}

/** Что окно оплаты отправляет на сервер */
export interface LoyaltyChoice {
  customerId: number | null;
  redeem: number;
}
