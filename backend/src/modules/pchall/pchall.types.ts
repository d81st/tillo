export interface ClubAppView {
  id: number;
  name: string;
  status: 'waiting' | 'active' | 'revoked';
  /** На связи последние 2 минуты */
  online: boolean;
  pairExpires: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  version: string;
  machine: string;
  createdAt: string;
}

export interface PcHostView {
  id: number;
  extId: string;
  name: string;
  zone: string;
  specs: string;
  status: 'free' | 'busy' | 'offline' | 'service';
  statusAt: string | null;
  appName: string;
}

export interface PcHallView {
  apps: ClubAppView[];
  pcs: PcHostView[];
  today: { sessions: number; minutes: number; revenue: number };
}

export interface PcSessionView {
  id: number;
  extId: string;
  pcName: string;
  customerName: string;
  startedAt: string;
  endedAt: string;
  minutes: number;
  amount: number;
  discount: number;
  cash: number;
  card: number;
  other: number;
  operator: string;
  tariff: string;
}

export interface AppRef {
  id: number;
  businessId: number;
  name: string;
}

export interface UploadResult {
  accepted: string[];
  duplicates: string[];
  rejected: Array<{ extId: string; error: string }>;
}
