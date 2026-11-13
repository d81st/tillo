export interface ClubApp {
  id: number;
  name: string;
  status: 'waiting' | 'active' | 'revoked';
  online: boolean;
  pairExpires: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  version: string;
  machine: string;
  createdAt: string;
}

export type PcStatus = 'free' | 'busy' | 'offline' | 'service';

export interface PcHost {
  id: number;
  extId: string;
  name: string;
  zone: string;
  specs: string;
  status: PcStatus;
  statusAt: string | null;
  appName: string;
}

export interface PcHall {
  apps: ClubApp[];
  pcs: PcHost[];
  today: { sessions: number; minutes: number; revenue: number };
}

export interface AppCode {
  id: number;
  code: string;
  expiresAt: string;
}
